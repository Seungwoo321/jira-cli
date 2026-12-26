import { loadConfig } from '../core/config.js';
import { getAuth } from '../core/auth.js';
import { addComment } from '../core/api/issues.js';
import { markdownToAdf } from '../core/adf.js';
import { createError } from '../core/errors.js';
import { emit, type OutputFormat } from '../output.js';
import { renderCommentCompact } from '../render/write-result.js';

export interface CommentOptions {
  /** 대상 이슈 키(positional). */
  key: string;
  /** 코멘트 본문 마크다운(positional). 빈 문자열/누락이면 INVALID_ARGS. */
  body: string;
  format: OutputFormat;
}

/** comment 의 구조화 결과 — 생성된 코멘트 id. */
export interface CommentResult {
  id: string;
}

export async function comment(opts: CommentOptions): Promise<void> {
  // 클라이언트측 가드 — fetch 이전에 실행되어야 한다.
  if (!opts.body || opts.body.trim().length === 0) {
    throw createError(
      'INVALID_ARGS',
      '코멘트 본문이 필요합니다',
      'jira comment <KEY> "<markdown>" — 본문은 비어 있을 수 없습니다'
    );
  }

  const config = loadConfig();
  const auth = getAuth(config);

  const adfBody = markdownToAdf(opts.body);
  const { id } = await addComment(config.jira.site, opts.key, adfBody, auth);

  const result: CommentResult = { id };

  if (opts.format === 'compact') {
    console.log(renderCommentCompact(result));
  } else {
    emit(result, 'json');
  }
}
