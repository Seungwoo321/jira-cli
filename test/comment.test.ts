import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { comment, type CommentOptions } from '../src/commands/comment.js';
import { renderCommentCompact } from '../src/render/write-result.js';
import { addComment } from '../src/core/api/issues.js';
import { markdownToAdf } from '../src/core/adf.js';
import { isJiraError } from '../src/core/errors.js';
import type { JiraConfig } from '../src/core/types.js';

const config: JiraConfig = {
  jira: {
    site: 'https://jira.example.org',
    project: 'DEMO',
    statusMapping: {},
  },
};

// ===== addComment (mocked fetch) — POST /issue/{key}/comment =====

describe('addComment', () => {
  it('POSTs { body: <ADF> } to /issue/{key}/comment and returns { id }', async () => {
    let calledUrl = '';
    let calledInit: any = null;
    const fetchImpl = (async (url: string, init: any) => {
      calledUrl = url;
      calledInit = init;
      return {
        ok: true,
        status: 201,
        statusText: 'Created',
        text: async () => JSON.stringify({ id: '90210' }),
      } as any;
    }) as unknown as typeof fetch;

    const adf = markdownToAdf('**중요** 배포 완료');
    const res = await addComment('https://jira.example.org', 'DEMO-1', adf, { email: 'user@example.org', token: 't' }, fetchImpl);

    expect(res).toEqual({ id: '90210' });
    expect(calledUrl).toBe('https://jira.example.org/rest/api/3/issue/DEMO-1/comment');
    expect(calledInit.method).toBe('POST');
    expect(JSON.parse(calledInit.body)).toEqual({ body: adf });
  });
});

// ===== comment() end-to-end (mocked fetch) =====

describe('comment() I/O wrapper', () => {
  const cfgPath = join(tmpdir(), `jira-cli-comment-${process.pid}.json`);
  let realFetch: typeof globalThis.fetch;
  let logSpy: ReturnType<typeof vi.spyOn>;

  const baseOpts = (over: Partial<CommentOptions>): CommentOptions => ({
    key: 'DEMO-1',
    body: '**중요** 배포 완료',
    format: 'json',
    ...over,
  });

  beforeAll(() => writeFileSync(cfgPath, JSON.stringify(config)));
  afterAll(() => rmSync(cfgPath, { force: true }));

  beforeEach(() => {
    realFetch = globalThis.fetch;
    vi.stubEnv('JIRA_EMAIL', 'user@example.org');
    vi.stubEnv('JIRA_API_TOKEN', 't');
    vi.stubEnv('JIRA_CLI_CONFIG', cfgPath);
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllEnvs();
    logSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it('happy path: md → ADF body, POST comment, emits { id }', async () => {
    let calledUrl = '';
    let calledInit: any = null;
    const fetchSpy = vi.fn(async (url: string, init: any) => {
      calledUrl = url;
      calledInit = init;
      return { ok: true, status: 201, statusText: 'Created', text: async () => JSON.stringify({ id: '90210' }) } as any;
    });
    globalThis.fetch = fetchSpy as any;

    await comment(baseOpts({}));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(calledUrl).toBe('https://jira.example.org/rest/api/3/issue/DEMO-1/comment');
    expect(calledInit.method).toBe('POST');

    // 본문은 markdownToAdf 로 변환된 ADF 여야 한다(**중요** → strong 마크).
    const sent = JSON.parse(calledInit.body);
    expect(sent.body).toEqual(markdownToAdf('**중요** 배포 완료'));
    expect(sent.body.type).toBe('doc');
    const firstPara = sent.body.content[0];
    expect(firstPara.type).toBe('paragraph');
    expect(firstPara.content[0]).toEqual({ type: 'text', text: '중요', marks: [{ type: 'strong' }] });

    const printed = JSON.parse(logSpy.mock.calls[0][0] as string);
    expect(printed).toEqual({ id: '90210' });
  });

  it('empty body → INVALID_ARGS BEFORE any fetch', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as any;

    await expect(comment(baseOpts({ body: '' }))).rejects.toMatchObject({
      success: false,
      error: { code: 'INVALID_ARGS' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('whitespace-only body → INVALID_ARGS BEFORE any fetch', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as any;

    await expect(comment(baseOpts({ body: '   ' }))).rejects.toMatchObject({
      success: false,
      error: { code: 'INVALID_ARGS' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

// ===== renderCommentCompact =====

describe('renderCommentCompact', () => {
  it('renders the comment id in human-readable form (not JSON)', () => {
    const text = renderCommentCompact({ id: '90210' });
    expect(text).toContain('90210');
    expect(() => JSON.parse(text)).toThrow();
  });
});
