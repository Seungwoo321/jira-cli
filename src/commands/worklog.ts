import { loadConfig } from '../core/config.js';
import { getAuth } from '../core/auth.js';
import { addWorklog } from '../core/api/issues.js';
import { markdownToAdf } from '../core/adf.js';
import { createError } from '../core/errors.js';
import { emit, type OutputFormat } from '../output.js';
import { renderWorklogCompact } from '../render/write-result.js';

export interface WorklogOptions {
  /** 대상 이슈 키(positional). */
  key: string;
  /** 소요시간(--time, 예: "3h", "1d 2h"). 빈 문자열/누락이면 INVALID_ARGS. */
  time: string;
  /** 코멘트 본문 마크다운(--comment). 지정 시 markdownToAdf 로 ADF 변환해 comment 에 주입. */
  comment?: string;
  /** 시작시각(--started, Jira Date-Time 포맷). 지정 시에만 started 전송(결정성). */
  started?: string;
  format: OutputFormat;
}

/** worklog 의 구조화 결과 — 생성된 worklog id. */
export interface WorklogResult {
  id: string;
}

/**
 * POST 본문을 조립한다. 순수 함수 — I/O 없음. `timeSpent` 는 항상, `started`/`comment` 는
 * 각각 --started / --comment 가 주어졌을 때만 포함한다(암묵적 시각 생성 없음).
 */
export function buildWorklogBody(opts: WorklogOptions): Record<string, unknown> {
  const body: Record<string, unknown> = { timeSpent: opts.time };
  if (opts.started) {
    body.started = opts.started;
  }
  if (opts.comment) {
    body.comment = markdownToAdf(opts.comment);
  }
  return body;
}

export async function worklog(opts: WorklogOptions): Promise<void> {
  // 클라이언트측 가드 — fetch 이전에 실행되어야 한다.
  if (!opts.time || opts.time.trim().length === 0) {
    throw createError(
      'INVALID_ARGS',
      '작업시간(--time)이 필요합니다',
      'jira worklog <KEY> --time <예: 3h> — --time 은 비어 있을 수 없습니다'
    );
  }

  const config = loadConfig();
  const auth = getAuth(config);

  const body = buildWorklogBody(opts);
  const { id } = await addWorklog(config.jira.site, opts.key, body, auth);

  const result: WorklogResult = { id };

  if (opts.format === 'compact') {
    console.log(renderWorklogCompact(result));
  } else {
    emit(result, 'json');
  }
}
