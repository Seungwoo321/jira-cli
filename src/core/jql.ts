/**
 * 순수 JQL 빌더. I/O 없음 — parse 된 list 옵션 + config 만으로 JQL 문자열을 만든다.
 *
 * 계정 비종속: project/상태후보/제외상태/스프린트 커스텀필드는 모두 config 에서 온다.
 * 하위작업 필터는 사이트별 이름("하위 작업" 등)을 하드코딩하지 않고 Jira 내장 함수
 * `subTaskIssueTypes()` 로 표현한다(로케일·이름 무관, 계정 비종속 일반화).
 */

import type { JiraConfig } from './types.js';
import { resolveStatusCandidates } from './status.js';

export interface ListJqlOptions {
  mine?: boolean;
  /** --assignee 를 team.members 로 해석한 accountId(해석 실패 시 원본 입력). */
  assigneeAccountId?: string;
  status?: string;
  type?: string;
  empty?: boolean;
  /** 전체 override — 지정 시 다른 조건을 무시하고 그대로 사용. */
  jql?: string;
  all?: boolean;
  sprint?: string;
  backlog?: boolean;
}

export interface BuiltListJql {
  main: string;
  /** --mine/--assignee 일 때만 채워지는 하위작업 보조 JQL. 아니면 null. */
  subtask: string | null;
}

export function quoteJql(value: string): string {
  return JSON.stringify(value);
}

function assigneeCondition(opts: ListJqlOptions): string | null {
  if (opts.mine) return 'assignee = currentUser()';
  if (opts.assigneeAccountId) return `assignee = ${quoteJql(opts.assigneeAccountId)}`;
  return null;
}

function statusInCondition(config: JiraConfig, status: string): string {
  const candidates = resolveStatusCandidates(config, status);
  return `status in (${candidates.map(quoteJql).join(', ')})`;
}

function excludeCondition(config: JiraConfig): string | null {
  const exclude = config.list?.excludeStatuses ?? [];
  if (exclude.length === 0) return null;
  return `status NOT IN (${exclude.map(quoteJql).join(', ')})`;
}

/**
 * list 옵션 → JQL(main + 선택적 subtask). --jql override 시 main 에 그대로 싣고
 * subtask 는 null.
 */
export function buildListJql(opts: ListJqlOptions, config: JiraConfig): BuiltListJql {
  if (opts.jql) {
    return { main: opts.jql, subtask: null };
  }

  const project = config.jira.project;
  // 명시적 --status 는 사용자가 상태를 직접 지정한 것 → 제외필터를 겹치지 않는다.
  const skipExclude = Boolean(opts.all) || Boolean(opts.status);

  const conditions: string[] = [`project = ${project}`];

  const assignee = assigneeCondition(opts);
  if (assignee) conditions.push(assignee);

  if (opts.status) conditions.push(statusInCondition(config, opts.status));

  if (!skipExclude) {
    const exclude = excludeCondition(config);
    if (exclude) conditions.push(exclude);
  }

  if (opts.type) conditions.push(`issuetype = ${quoteJql(opts.type)}`);
  if (opts.empty) conditions.push('description is EMPTY');

  if (opts.backlog) {
    conditions.push('sprint is EMPTY');
  } else if (opts.sprint) {
    const s = opts.sprint.toLowerCase();
    if (s === 'current' || s === 'active') {
      conditions.push('sprint in openSprints()');
    } else if (s === 'next' || s === 'future') {
      conditions.push('sprint in futureSprints()');
    } else {
      conditions.push(`sprint = ${quoteJql(opts.sprint)}`);
    }
  }

  const main = conditions.join(' AND ') + ' ORDER BY updated DESC';

  // 하위작업 보조 JQL: 하위작업은 스프린트가 직접 할당되지 않아 sprint 조건에
  // 걸리지 않으므로, 담당자 기준으로만 별도 조회해 병합한다(호출부에서 dedup).
  let subtask: string | null = null;
  if (opts.mine || opts.assigneeAccountId) {
    const sub: string[] = [`project = ${project}`];
    const subAssignee = assigneeCondition(opts);
    if (subAssignee) sub.push(subAssignee);
    sub.push('issuetype in subTaskIssueTypes()');
    if (opts.status) {
      sub.push(statusInCondition(config, opts.status));
    } else if (!opts.all) {
      const exclude = excludeCondition(config);
      if (exclude) sub.push(exclude);
    }
    subtask = sub.join(' AND ') + ' ORDER BY updated DESC';
  }

  return { main, subtask };
}
