/**
 * list — 프로젝트 이슈를 JQL 로 검색해 정규화 목록으로 출력한다.
 *
 * 플래그: --mine / --assignee / --status / --type / --empty / --jql / --limit /
 *         --all / --sprint / --backlog / --json.
 * JQL 은 core/jql.buildListJql 이 config 기반으로 만든다(계정 비종속).
 * --mine/--assignee 는 하위작업 보조 JQL 결과를 병합하되 key 로 중복 제거한다.
 * 출력: --json → { total, issues[], query }, 기본 → 스프린트/상태 그룹 트리.
 */

import { loadConfig } from '../core/config.js';
import { getAuth, type JiraAuth } from '../core/auth.js';
import { searchIssues } from '../core/api/issues.js';
import { buildListJql } from '../core/jql.js';
import { getSprintFieldId } from '../core/sprint.js';
import { findTeamMember, getTeamMemberName } from '../core/members.js';
import { outputJson } from '../output.js';
import { renderList } from '../render/list.js';
import type { JiraConfig, JiraIssue, ListIssueRow, ListOutput } from '../core/types.js';

export interface ListOptions {
  mine?: boolean;
  assignee?: string;
  status?: string;
  type?: string;
  empty?: boolean;
  jql?: string;
  all?: boolean;
  sprint?: string;
  backlog?: boolean;
  limit?: number;
  json?: boolean;
}

interface SprintValue {
  id?: number;
  name: string;
  state?: string;
}

/** 스프린트 배열에서 대표 이름을 뽑는다: 활성 우선, 없으면 마지막. */
function getSprintName(sprints: SprintValue[] | null | undefined): string | null {
  if (!sprints || sprints.length === 0) return null;
  const active = sprints.find((s) => s.state === 'active');
  if (active) return active.name;
  return sprints[sprints.length - 1]?.name ?? null;
}

/**
 * 요청 필드 = config.jira.fields.list ∪ { duedate, priority, subtasks, parent, sprint필드 }.
 * 순서 보존 + 중복 제거.
 */
export function buildListFields(config: JiraConfig): string[] {
  const base = config.jira.fields?.list ?? ['summary', 'status', 'assignee', 'issuetype', 'updated'];
  const sprintField = getSprintFieldId(config);
  const set = new Set<string>([...base, 'duedate', 'priority', 'subtasks', 'parent']);
  if (sprintField) set.add(sprintField);
  return [...set];
}

/**
 * 원본 Jira 이슈 → 정규화 행(ListIssueRow). 순수 함수 — I/O 없음.
 * assignee 는 team.members 로 해석(실패 시 displayName 폴백), 스프린트는
 * config 매핑 필드에서 읽는다(계정 비종속).
 */
export function buildListRow(
  issue: JiraIssue,
  config: JiraConfig,
  sprintField?: string
): ListIssueRow {
  const f = issue.fields;
  // 스프린트 필드 ID 는 config 매핑에서만 온다 — 미매핑이면 사이트 고유 ID 를
  // 하드코딩하지 않고 스프린트 그룹핑을 건너뛴다(sprint=null → 백로그 취급).
  const fieldId = sprintField ?? getSprintFieldId(config);
  const sprints = (fieldId
    ? (f as unknown as Record<string, unknown>)[fieldId]
    : undefined) as SprintValue[] | null | undefined;

  return {
    key: issue.key,
    summary: f.summary,
    status: f.status.name,
    statusCategory: f.status.statusCategory.name,
    assignee: f.assignee
      ? getTeamMemberName(f.assignee.accountId, config, f.assignee.displayName)
      : null,
    issuetype: f.issuetype.name,
    updated: f.updated,
    sprint: getSprintName(sprints),
    duedate: f.duedate ?? null,
    priority: f.priority?.name ?? null,
    parent: f.parent ? { key: f.parent.key, summary: f.parent.fields.summary } : null,
  };
}

/**
 * list 의 순수(부작용 없는) 코어: JQL 구성 → 검색 → 하위작업 병합/dedup → 정규화.
 * console 출력을 하지 않고 ListOutput 데이터만 반환한다(테스트 용이).
 */
export async function runList(
  opts: ListOptions,
  config: JiraConfig,
  auth: JiraAuth,
  fetchImpl?: typeof fetch
): Promise<ListOutput> {
  const site = config.jira.site;
  const sprintField = getSprintFieldId(config);
  const limit = opts.limit ?? config.defaults?.listLimit ?? 30;
  const fields = buildListFields(config);

  // --assignee 이름 → accountId 해석(실패 시 원본 입력 유지).
  let assigneeAccountId: string | undefined;
  if (opts.assignee) {
    const member = findTeamMember(config, opts.assignee);
    assigneeAccountId = member?.accountId ?? opts.assignee;
  }

  const built = buildListJql({ ...opts, assigneeAccountId }, config);

  const mainIssues = await searchIssues(site, built.main, auth, fields, limit, fetchImpl);

  const merged: JiraIssue[] = [...mainIssues];
  if (built.subtask && merged.length < limit) {
    const subIssues = await searchIssues(site, built.subtask, auth, fields, limit, fetchImpl);
    const seen = new Set(merged.map((i) => i.key));
    for (const st of subIssues) {
      if (!seen.has(st.key)) {
        merged.push(st);
        seen.add(st.key);
        if (merged.length === limit) break;
      }
    }
  }

  const rows = merged.map((issue) => buildListRow(issue, config, sprintField));

  return {
    total: rows.length,
    issues: rows,
    query: {
      jql: built.main,
      subtaskJql: mainIssues.length < limit ? built.subtask : null,
      mine: opts.mine ?? false,
      assignee: opts.assignee ?? null,
      status: opts.status ?? null,
      type: opts.type ?? null,
      sprint: opts.sprint ?? null,
      backlog: opts.backlog ?? false,
      empty: opts.empty ?? false,
      all: opts.all ?? false,
      limit,
    },
  };
}

export async function list(opts: ListOptions): Promise<void> {
  const config = loadConfig();
  const auth = getAuth(config);
  const output = await runList(opts, config, auth);

  if (opts.json) {
    outputJson(output);
  } else {
    console.log(renderList(output));
  }
}
