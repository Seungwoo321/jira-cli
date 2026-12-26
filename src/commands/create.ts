import { loadConfig } from '../core/config.js';
import { getAuth } from '../core/auth.js';
import { createIssue } from '../core/api/issues.js';
import { findTeamMember } from '../core/members.js';
import { resolvePriorityId } from '../core/priority.js';
import { markdownToAdf } from '../core/adf.js';
import { createError } from '../core/errors.js';
import { emit, type OutputFormat } from '../output.js';
import { renderCreateCompact } from '../render/create.js';
import type { JiraConfig } from '../core/types.js';

export interface CreateOptions {
  /** 이슈 타입 이름(--type). 필수. 하위작업 타입이면 --parent 와 함께 쓴다. */
  type: string;
  /** 요약(--summary). 필수. */
  summary: string;
  /** 설명 마크다운(--description). 지정 시 markdownToAdf 로 ADF 변환. */
  description?: string;
  /** 라벨 배열(--labels a,b 를 comma-split 한 결과). 전달값을 그대로 fields.labels 에 병합. */
  labels?: string[];
  /** 우선순위 이름(--priority). config.jira.priorities 로 id 해석. */
  priority?: string;
  /** 부모 이슈 키(--parent). 하위작업 생성 시. */
  parent?: string;
  /** Epic 키(--epic). config.jira.fields.mapping.epicLink 필드 id 로 주입. */
  epic?: string;
  /** 담당자 이름/별칭(--assignee). team.members 로 accountId 해석. */
  assignee?: string;
  format: OutputFormat;
}

/** create 의 구조화 결과. url = config.jira.site + /browse/ + key. */
export interface CreateResult {
  key: string;
  url: string;
}

/**
 * POST /rest/api/3/issue 의 `fields` 객체를 조립한다. 순수 함수 — I/O 없음.
 * 클라이언트측 가드를 여기서 실행하므로, 실패 시 던져진 에러가 fetch 전에 전파된다:
 *   - --assignee 를 team.members 로 해석 못 하면 ASSIGNEE_NOT_FOUND.
 *   - --epic 이 주어졌는데 config.jira.fields.mapping.epicLink 매핑이 없으면 CONFIG_ERROR.
 *   - --priority 가 config.jira.priorities 로 해석 안 되면 CONFIG_ERROR(resolvePriorityId).
 */
export function buildCreateFields(
  opts: CreateOptions,
  config: JiraConfig
): Record<string, unknown> {
  if (!opts.type.trim() || !opts.summary.trim()) {
    throw createError('INVALID_ARGS', 'Issue type and summary are required');
  }
  const fields: Record<string, unknown> = {
    project: { key: config.jira.project },
    issuetype: { name: opts.type },
    summary: opts.summary,
  };

  if (opts.description) {
    fields.description = markdownToAdf(opts.description);
  }

  if (opts.labels && opts.labels.length > 0) {
    fields.labels = opts.labels;
  }

  if (opts.priority) {
    fields.priority = { id: resolvePriorityId(opts.priority, config) };
  }

  if (opts.parent) {
    fields.parent = { key: opts.parent };
  }

  // assignee 가드 — fetch 전에 실행되어야 한다.
  if (opts.assignee) {
    const member = findTeamMember(config, opts.assignee);
    if (!member?.accountId?.trim()) {
      throw createError(
        'ASSIGNEE_NOT_FOUND',
        `팀 멤버를 찾을 수 없습니다: ${opts.assignee}`,
        'config.team.members 에 name/alias/jira 로 등록된 담당자만 지정할 수 있습니다.'
      );
    }
    fields.assignee = { accountId: member.accountId };
  }

  // epic 가드 — fetch 전에 실행되어야 한다.
  if (opts.epic) {
    const epicField = config.jira.fields?.mapping?.epicLink;
    if (!epicField?.trim() || Object.hasOwn(fields, epicField) || epicField === '__proto__') {
      throw createError(
        'CONFIG_ERROR',
        'Epic Link 필드 매핑이 없습니다',
        'config.jira.fields.mapping.epicLink 에 사이트별 Epic Link 커스텀 필드 id 를 설정하세요 (예: "customfield_10014").'
      );
    }
    fields[epicField] = opts.epic;
  }

  return fields;
}

export async function create(opts: CreateOptions): Promise<void> {
  const config = loadConfig();
  const auth = getAuth(config);

  // 가드가 여기서 던지면 createIssue(fetch)에 도달하지 않는다.
  const fields = buildCreateFields(opts, config);

  const { key } = await createIssue(config.jira.site, fields, auth);
  const result: CreateResult = { key, url: `${config.jira.site}/browse/${key}` };

  if (opts.format === 'compact') {
    console.log(renderCreateCompact(result));
  } else {
    emit(result, 'json');
  }
}
