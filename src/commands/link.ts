import { loadConfig } from '../core/config.js';
import { getAuth } from '../core/auth.js';
import { createIssueLink } from '../core/api/issues.js';
import { createError } from '../core/errors.js';
import { emit, type OutputFormat } from '../output.js';
import { renderLinkCompact } from '../render/write-result.js';
import type { JiraConfig } from '../core/types.js';

export interface LinkOptions {
  /** 링크 기점 이슈 키(positional, inwardIssue). */
  from: string;
  /** 링크 타입 이름(positional). config.jira.linkTypes 로 대소문자 무시 검증. */
  type: string;
  /** 링크 종점 이슈 키(positional, outwardIssue). */
  to: string;
  format: OutputFormat;
}

/** link 의 구조화 결과 — 입력으로 합성한 방향성 링크(FROM → TYPE → TO). */
export interface LinkResult {
  from: string;
  type: string;
  to: string;
}

/**
 * `<TYPE>` 을 config.jira.linkTypes 허용목록으로 대소문자 무시 해석해 표준 표기를 돌려준다.
 * 순수 함수 — I/O 없음. 허용목록에 없으면 INVALID_ARGS 를 던진다(fetch 이전).
 * details 에 허용된 링크타입 목록을 안내한다.
 */
export function resolveLinkType(type: string, config: JiraConfig): string {
  const allow = config.jira.linkTypes ?? [];
  const norm = type.toLowerCase().trim();
  const match = allow.find((t) => t.toLowerCase().trim() === norm);
  if (!match) {
    throw createError(
      'INVALID_ARGS',
      `알 수 없는 링크타입입니다: ${type}`,
      allow.length > 0
        ? `허용 링크타입: ${allow.join(', ')}`
        : 'config.jira.linkTypes 에 사이트별 허용 링크타입을 설정하세요 (예: ["Relates","Blocks","Duplicates"]).'
    );
  }
  return match;
}

export async function link(opts: LinkOptions): Promise<void> {
  const config = loadConfig();
  const auth = getAuth(config);

  // 가드: 허용목록에 없으면 createIssueLink(fetch)에 도달하지 않는다.
  const canonicalType = resolveLinkType(opts.type, config);

  await createIssueLink(
    config.jira.site,
    {
      type: { name: canonicalType },
      inwardIssue: { key: opts.from },
      outwardIssue: { key: opts.to },
    },
    auth
  );

  const result: LinkResult = { from: opts.from, type: canonicalType, to: opts.to };

  if (opts.format === 'compact') {
    console.log(renderLinkCompact(result));
  } else {
    emit(result, 'json');
  }
}
