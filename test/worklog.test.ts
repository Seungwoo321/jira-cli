import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { worklog, buildWorklogBody, type WorklogOptions } from '../src/commands/worklog.js';
import { renderWorklogCompact } from '../src/render/write-result.js';
import { addWorklog } from '../src/core/api/issues.js';
import { markdownToAdf } from '../src/core/adf.js';
import type { JiraConfig } from '../src/core/types.js';

const config: JiraConfig = {
  jira: {
    site: 'https://jira.example.org',
    project: 'DEMO',
    statusMapping: {},
  },
};

// ===== addWorklog (mocked fetch) — POST /issue/{key}/worklog?adjustEstimate=auto =====

describe('addWorklog', () => {
  it('POSTs body to /issue/{key}/worklog?adjustEstimate=auto and returns { id }', async () => {
    let calledUrl = '';
    let calledInit: any = null;
    const fetchImpl = (async (url: string, init: any) => {
      calledUrl = url;
      calledInit = init;
      return { ok: true, status: 201, statusText: 'Created', text: async () => JSON.stringify({ id: '55501' }) } as any;
    }) as unknown as typeof fetch;

    const res = await addWorklog(
      'https://jira.example.org',
      'DEMO-1',
      { timeSpent: '3h' },
      { email: 'user@example.org', token: 't' },
      fetchImpl
    );

    expect(res).toEqual({ id: '55501' });
    expect(calledUrl).toBe('https://jira.example.org/rest/api/3/issue/DEMO-1/worklog?adjustEstimate=auto');
    expect(calledInit.method).toBe('POST');
    expect(JSON.parse(calledInit.body)).toEqual({ timeSpent: '3h' });
  });
});

// ===== buildWorklogBody (pure) =====

describe('buildWorklogBody', () => {
  const base = (over: Partial<WorklogOptions>): WorklogOptions => ({
    key: 'DEMO-1',
    time: '3h',
    format: 'json',
    ...over,
  });

  it('body has only timeSpent when neither --started nor --comment given (deterministic, no implicit now)', () => {
    const body = buildWorklogBody(base({}));
    expect(body).toEqual({ timeSpent: '3h' });
    expect('started' in body).toBe(false);
  });

  it('includes started only when --started is given', () => {
    const body = buildWorklogBody(base({ started: '2024-01-02T10:00:00.000+0000' }));
    expect(body).toEqual({ timeSpent: '3h', started: '2024-01-02T10:00:00.000+0000' });
  });

  it('includes comment as ADF only when --comment is given', () => {
    const body = buildWorklogBody(base({ comment: '**리뷰** 완료' }));
    expect(body.timeSpent).toBe('3h');
    expect(body.comment).toEqual(markdownToAdf('**리뷰** 완료'));
  });
});

// ===== worklog() end-to-end (mocked fetch) =====

describe('worklog() I/O wrapper', () => {
  const cfgPath = join(tmpdir(), `jira-cli-worklog-${process.pid}.json`);
  let realFetch: typeof globalThis.fetch;
  let logSpy: ReturnType<typeof vi.spyOn>;

  const baseOpts = (over: Partial<WorklogOptions>): WorklogOptions => ({
    key: 'DEMO-1',
    time: '3h',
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

  it('happy path: POST worklog?adjustEstimate=auto with {timeSpent}, emits { id }', async () => {
    let calledUrl = '';
    let calledInit: any = null;
    const fetchSpy = vi.fn(async (url: string, init: any) => {
      calledUrl = url;
      calledInit = init;
      return { ok: true, status: 201, statusText: 'Created', text: async () => JSON.stringify({ id: '55501' }) } as any;
    });
    globalThis.fetch = fetchSpy as any;

    await worklog(baseOpts({}));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(calledUrl).toBe('https://jira.example.org/rest/api/3/issue/DEMO-1/worklog?adjustEstimate=auto');
    expect(calledInit.method).toBe('POST');
    expect(JSON.parse(calledInit.body)).toEqual({ timeSpent: '3h' });

    const printed = JSON.parse(logSpy.mock.calls[0][0] as string);
    expect(printed).toEqual({ id: '55501' });
  });

  it('sends started + comment(ADF) when both flags given', async () => {
    let calledInit: any = null;
    const fetchSpy = vi.fn(async (_url: string, init: any) => {
      calledInit = init;
      return { ok: true, status: 201, statusText: 'Created', text: async () => JSON.stringify({ id: '55502' }) } as any;
    });
    globalThis.fetch = fetchSpy as any;

    await worklog(baseOpts({ started: '2024-01-02T10:00:00.000+0000', comment: '**리뷰** 완료' }));

    const sent = JSON.parse(calledInit.body);
    expect(sent.timeSpent).toBe('3h');
    expect(sent.started).toBe('2024-01-02T10:00:00.000+0000');
    expect(sent.comment).toEqual(markdownToAdf('**리뷰** 완료'));
  });

  it('missing --time → INVALID_ARGS BEFORE any fetch', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as any;

    await expect(worklog(baseOpts({ time: '' }))).rejects.toMatchObject({
      success: false,
      error: { code: 'INVALID_ARGS' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('whitespace-only --time → INVALID_ARGS BEFORE any fetch', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as any;

    await expect(worklog(baseOpts({ time: '   ' }))).rejects.toMatchObject({
      success: false,
      error: { code: 'INVALID_ARGS' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

// ===== renderWorklogCompact =====

describe('renderWorklogCompact', () => {
  it('renders the worklog id in human-readable form (not JSON)', () => {
    const text = renderWorklogCompact({ id: '55501' });
    expect(text).toContain('55501');
    expect(() => JSON.parse(text)).toThrow();
  });
});
