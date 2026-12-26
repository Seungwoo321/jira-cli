import { loadConfig } from '../core/config.js';
import { getAuth, type JiraAuth } from '../core/auth.js';
import { searchIssues } from '../core/api/issues.js';
import { getSprintFieldId, collectSprints, type SprintObject } from '../core/sprint.js';
import { getTeamMemberName } from '../core/members.js';
import { outputJson } from '../output.js';
import { renderMySprint } from '../render/my-sprint.js';
import type {
  JiraConfig,
  JiraIssue,
  MySprintOutput,
  MySprintRow,
  SprintInfo,
} from '../core/types.js';

export interface MySprintOptions {
  json?: boolean;
}

/**
 * 순수 코어 의존성. search 는 (jql, fields, maxResults) → 이슈배열. 테스트에서 모킹해
 * 실제 발행된 JQL 순서·절을 검증한다(라이브 Jira 없음). currentUser() 는 JQL 내장
 * 함수로 서버가 해석하므로 accountId 를 별도로 주입하지 않는다(my-tickets 와 동일 패턴).
 */
export interface MySprintDeps {
  search: (jql: string, fields: string[], maxResults: number) => Promise<JiraIssue[]>;
  config: JiraConfig;
}

/** 행 조립에 필요한 필드(정규화 대상만 요청 — 토큰효율 계약). */
const ROW_FIELDS = ['summary', 'status', 'issuetype', 'priority', 'updated', 'assignee'];

/** SprintObject → 출력용 SprintInfo(표시 필드만). */
function toSprintInfo(s: SprintObject): SprintInfo {
  return {
    id: s.id,
    name: s.name,
    state: s.state,
    startDate: s.startDate ?? null,
    endDate: s.endDate ?? null,
  };
}

/** 원본 이슈 → my-sprint 정규화 행. assignee 는 team.members 로 해석. */
function toSprintRow(issue: JiraIssue, config: JiraConfig, carriedOver: boolean): MySprintRow {
  const f = issue.fields;
  return {
    key: issue.key,
    summary: f.summary,
    status: f.status.name,
    statusCategory: f.status.statusCategory.name,
    statusCategoryKey: f.status.statusCategory.key,
    issuetype: f.issuetype?.name ?? null,
    assignee: f.assignee
      ? getTeamMemberName(f.assignee.accountId, config, f.assignee.displayName)
      : null,
    priority: f.priority?.name ?? null,
    updated: f.updated,
    carriedOver,
  };
}

/**
 * my-sprint 의 순수(부작용 없는) 코어. active 게이트로 활성 스프린트를 확정하고,
 * 있으면 current/carryover 를 조회해 교차 마킹까지 마친 구조화 결과를 돌려준다.
 * console 출력 없음(테스트 용이) — 종료코드 처리는 I/O 래퍼가 한다.
 */
export async function runMySprint(deps: MySprintDeps): Promise<MySprintOutput> {
  const { search, config } = deps;
  const project = config.jira.project;
  const sprintField = getSprintFieldId(config);
  const jqls: string[] = [];

  const run = async (jql: string, fields: string[], max: number): Promise<JiraIssue[]> => {
    jqls.push(jql);
    return search(jql, fields, max);
  };

  // ── 1. active 스프린트 게이트 ───────────────────────────────────────
  // openSprints() 는 Jira JQL 내장 함수(계정 비종속). 스프린트 객체를 얻으려면
  // 매핑된 스프린트 필드를 요청해야 한다 — 미매핑이면 활성 스프린트를 식별할 수 없다.
  const gateFields = sprintField ? [sprintField, 'summary'] : ['summary'];
  const gateIssues = await run(
    `project = ${project} AND sprint in openSprints()`,
    gateFields,
    1
  );

  // 반환 이슈의 스프린트 이력에서 현재 진행 중(state=active)인 스프린트를 고른다.
  const activeSprintObj =
    (sprintField
      ? collectSprints(gateIssues, sprintField).find((s) => s.state === 'active')
      : undefined) ?? null;

  // ── 활성 스프린트 없음 → 빈 결과 + diagnostic, 종료코드 1(래퍼) ─
  if (!activeSprintObj) {
    return {
      activeSprint: null,
      current: [],
      carryover: [],
      carriedKeys: [],
      diagnostic: sprintField
        ? `No active sprint for project ${project} (sprint in openSprints() matched no active sprint).`
        : `Sprint field is not configured (config.jira.fields.mapping.sprint); cannot resolve active sprint for project ${project}.`,
      query: { jqls },
    };
  }

  // ── 2. current: open 스프린트의 내 배정(신규+이월 혼재) ──────────────
  const currentIssues = await run(
    'assignee = currentUser() AND sprint in openSprints() ORDER BY status ASC, priority DESC',
    ROW_FIELDS,
    50
  );

  // ── 3. carryover 후보: closed 스프린트의 내 미완료 항목 ──────────────
  const carryoverIssues = await run(
    'assignee = currentUser() AND sprint in closedSprints() AND statusCategory != Done ' +
      'ORDER BY updated DESC',
    ROW_FIELDS,
    20
  );

  // ── 교차: current ∩ carryover key = 실제 이월 ────────────────
  const carryoverKeys = new Set(carryoverIssues.map((i) => i.key));
  const currentKeys = new Set(currentIssues.map((i) => i.key));
  const carriedSet = new Set([...currentKeys].filter((k) => carryoverKeys.has(k)));

  const current = currentIssues.map((i) => toSprintRow(i, config, carriedSet.has(i.key)));
  const carryover = carryoverIssues.map((i) => toSprintRow(i, config, carriedSet.has(i.key)));

  return {
    activeSprint: toSprintInfo(activeSprintObj),
    current,
    carryover,
    carriedKeys: [...carriedSet],
    diagnostic: null,
    query: { jqls },
  };
}

export async function mySprint(opts: MySprintOptions): Promise<void> {
  const config = loadConfig();
  const auth: JiraAuth = getAuth(config);
  const site = config.jira.site;

  const deps: MySprintDeps = {
    config,
    search: (jql, fields, maxResults) => searchIssues(site, jql, auth, fields, maxResults),
  };

  const output = await runMySprint(deps);

  if (opts.json) {
    outputJson(output);
  } else {
    console.log(renderMySprint(output));
  }

  // 활성 스프린트 없음은 구조화 결과를 낸 뒤 종료코드 1 로 종료한다.
  if (output.activeSprint === null) {
    process.exit(1);
  }
}
