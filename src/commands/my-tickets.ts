import { quoteJql } from '../core/jql.js';
import { loadConfig } from '../core/config.js';
import { getAuth, type JiraAuth } from '../core/auth.js';
import { searchIssues } from '../core/api/issues.js';
import {
  getSprintFieldId,
  getQaBacklogSprintName,
  collectSprints,
  computeSprintMode,
  selectTargetSprints,
  type SprintObject,
} from '../core/sprint.js';
import { assembleStoryTree, toMyRow, isDone } from '../core/story-tree.js';
import { isJiraError } from '../core/errors.js';
import { outputJson } from '../output.js';
import { renderMyTickets } from '../render/my-tickets.js';
import type { JiraConfig, JiraIssue, MyTicketsOutput, SprintInfo } from '../core/types.js';

export interface MyTicketsOptions {
  json?: boolean;
}

/**
 * 순수 코어의 의존성. search 는 (jql, fields, maxResults) → 이슈배열. 테스트에서
 * 모킹해 실제 실행된 JQL 순서를 검증한다(라이브 Jira 없음).
 */
export interface MyTicketsDeps {
  search: (jql: string, fields: string[], maxResults: number) => Promise<JiraIssue[]>;
  config: JiraConfig;
  /** 결정적 판정을 위한 "오늘"(pending 판정 기준). */
  today: Date;
}

function sprintInClause(names: string[]): string {
  return `sprint in (${names.map(quoteJql).join(', ')})`;
}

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

/**
 * my-tickets 의 순수(부작용 없는) 코어. 6단계 JQL 을 순서대로 발행하고 결과를
 * 조립해 구조화 결과를 돌려준다. console 출력 없음(테스트 용이).
 */
export async function runMyTickets(deps: MyTicketsDeps): Promise<MyTicketsOutput> {
  const { search, config, today } = deps;
  const project = config.jira.project;
  const sprintField = getSprintFieldId(config);
  const qaBacklogName = getQaBacklogSprintName(config);
  const jqls: string[] = [];

  const run = async (jql: string, fields: string[], max: number): Promise<JiraIssue[]> => {
    jqls.push(jql);
    return search(jql, fields, max);
  };

  // sprintField 미매핑이면 스프린트 감지 자체가 불가 → none 으로 폴백, 트리 비움.
  let sprints: SprintObject[] = [];
  if (sprintField) {
    const detectJql = `project = ${project} ORDER BY updated DESC`;
    let detectIssues = await run(detectJql, [sprintField], 5);
    sprints = collectSprints(detectIssues, sprintField);
    // 최근 5건에서 스프린트가 안 잡히면 20건으로 한 번 더(재시도).
    if (sprints.length === 0) {
      detectIssues = await run(detectJql, [sprintField], 20);
      sprints = collectSprints(detectIssues, sprintField);
    }
  }

  const sprintMode = computeSprintMode(sprints, today);
  const targetSprints = selectTargetSprints(sprints, sprintMode, today);
  const names = targetSprints.map((s) => s.name);

  const treeFields = ['summary', 'status', 'issuetype', 'parent', 'assignee'];

  let myItems: JiraIssue[] = [];
  let sprintIssues: JiraIssue[] = [];
  let mySubtasks: JiraIssue[] = [];
  let unassignedIssues: JiraIssue[] = [];

  const inClause = names.length > 0 ? sprintInClause(names) : null;

  if (inClause) {
    const rawMyItems = await run(
      `${inClause} AND assignee = currentUser() ORDER BY status ASC`,
      treeFields,
      50
    );
    myItems = rawMyItems.filter((i) => !isDone(i)); // done 은 클라이언트 측 제외

    sprintIssues = await run(`${inClause} ORDER BY status ASC`, treeFields, 100);
    const parentKeys = [...new Set(sprintIssues.map((i) => i.key))];

    if (parentKeys.length > 0) {
      mySubtasks = await run(
        `parent in (${parentKeys.join(', ')}) AND assignee = currentUser() ` +
          `ORDER BY parent ASC, status ASC`,
        treeFields,
        100
      );
    }
  }

  const tree = assembleStoryTree(myItems, mySubtasks, sprintIssues, config);

  let qaBacklog: MyTicketsOutput['qaBacklog'] = null;
  try {
    const qaIssues = await run(
      `${sprintInClause([qaBacklogName])} AND assignee = currentUser()`,
      treeFields,
      50
    );
    const rows = qaIssues.filter((i) => !isDone(i)).map((i) => toMyRow(i, config));
    qaBacklog = {
      sprintName: qaBacklogName,
      inProgress: rows.filter((r) => r.statusCategoryKey === 'indeterminate'),
      toDo: rows.filter((r) => r.statusCategoryKey !== 'indeterminate'),
    };
  } catch (err) {
    // 스프린트가 존재하지 않으면 Jira 가 에러를 낸다 → 섹션 조용히 생략(null 유지).
    if (!isJiraError(err)) throw err;
  }

  if (inClause) {
    unassignedIssues = await run(
      `${inClause} AND assignee is EMPTY ORDER BY created DESC`,
      treeFields,
      20
    );
    unassignedIssues = unassignedIssues.filter((i) => !isDone(i));
  }

  const unassigned = unassignedIssues.map((i) => toMyRow(i, config));

  return {
    sprintMode,
    sprints: targetSprints.map(toSprintInfo),
    tree,
    qaBacklog,
    unassigned,
    query: { jqls },
  };
}

export async function myTickets(opts: MyTicketsOptions): Promise<void> {
  const config = loadConfig();
  const auth: JiraAuth = getAuth(config);
  const site = config.jira.site;

  const deps: MyTicketsDeps = {
    config,
    today: new Date(),
    search: (jql, fields, maxResults) => searchIssues(site, jql, auth, fields, maxResults),
  };

  const output = await runMyTickets(deps);

  if (opts.json) {
    outputJson(output);
  } else {
    console.log(renderMyTickets(output));
  }
}
