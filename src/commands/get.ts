/**
 * get — 단일 Jira 이슈를 조회해 정규화 출력한다.
 *
 * 키 결정: positional <KEY> 또는 --from-branch(현재 브랜치에서 추출).
 * 출력: 기본 pretty JSON, --format compact 는 사람용 렌더.
 * 원본 Jira 응답은 그대로 흘리지 않고 IssueOutput 으로 정규화한다.
 */

import { loadConfig } from '../core/config.js';
import { getAuth } from '../core/auth.js';
import { getIssue } from '../core/api/issues.js';
import { getTeamMemberName } from '../core/members.js';
import { resolveTicketFromBranch } from '../core/branch.js';
import { adfToText } from '../core/adf.js';
import { createError } from '../core/errors.js';
import { emit, type OutputFormat } from '../output.js';
import { renderIssueCompact } from '../render/issue.js';
import type { IssueOutput, JiraConfig, JiraIssue } from '../core/types.js';

/**
 * Jira 원본 이슈를 정규화 출력(IssueOutput)으로 변환한다. 순수 함수 — I/O 없음.
 * assignee/reporter 이름은 team.members 로 해석하고 실패 시 displayName 으로 폴백,
 * description/comment 본문은 ADF → 평문, comments 는 최근 N 건만 담는다.
 */
export function buildIssueOutput(issue: JiraIssue, config: JiraConfig): IssueOutput {
  const f = issue.fields;
  const recentN = config.defaults?.includeComments ?? 5;

  return {
    key: issue.key,
    summary: f.summary,
    description: f.description ? adfToText(f.description) : null,
    status: f.status.name,
    statusCategory: f.status.statusCategory.name,
    assignee: f.assignee
      ? {
          name: getTeamMemberName(f.assignee.accountId, config, f.assignee.displayName),
          accountId: f.assignee.accountId,
        }
      : null,
    reporter: f.reporter
      ? {
          name: getTeamMemberName(f.reporter.accountId, config, f.reporter.displayName),
          accountId: f.reporter.accountId,
        }
      : null,
    issuetype: f.issuetype.name,
    priority: f.priority?.name ?? null,
    duedate: f.duedate ?? null,
    parent: f.parent ? { key: f.parent.key, summary: f.parent.fields.summary } : null,
    subtasks: (f.subtasks ?? []).map((st) => ({
      key: st.key,
      summary: st.fields.summary,
      status: st.fields.status.name,
    })),
    labels: f.labels ?? [],
    created: f.created,
    updated: f.updated,
    comments: (recentN > 0 ? (f.comment?.comments ?? []).slice(-recentN) : []).map((c) => ({
      id: c.id,
      author: c.author.displayName,
      body: adfToText(c.body),
      created: c.created,
    })),
    url: `${config.jira.site}/browse/${issue.key}`,
  };
}

export interface GetOptions {
  key?: string;
  fromBranch?: boolean;
  format: OutputFormat;
}

export async function get(opts: GetOptions): Promise<void> {
  const config = loadConfig();
  const auth = getAuth(config);

  let key: string;
  if (opts.key) {
    key = opts.key;
  } else if (opts.fromBranch) {
    key = resolveTicketFromBranch(config);
  } else {
    throw createError(
      'INVALID_ARGS',
      '이슈 키가 필요합니다',
      'jira get <KEY> 또는 jira get --from-branch 를 사용하세요'
    );
  }

  const fields = config.jira.fields?.default ?? [];
  const issue = await getIssue(config.jira.site, key, auth, fields);
  const output = buildIssueOutput(issue, config);

  if (opts.format === 'compact') {
    console.log(renderIssueCompact(output));
  } else {
    emit(output, 'json');
  }
}
