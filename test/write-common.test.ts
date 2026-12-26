/**
 * write 명령 공통 계약 테스트.
 *   모든 write 명령은 기본 구조화 JSON, --format compact 는 동일 데이터의 사람용 렌더.
 *   write 의 Jira REST 호출이 401/403/404/그외/네트워크 실패로 응답하면
 *           client.ts 매핑(AUTH_INVALID/PERMISSION_DENIED/TICKET_NOT_FOUND/UNKNOWN_ERROR/
 *           NETWORK_ERROR)의 구조화 에러를 그대로 재사용해 종료한다.
 */

import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { worklog } from '../src/commands/worklog.js';
import { link } from '../src/commands/link.js';
import type { JiraConfig } from '../src/core/types.js';

const config: JiraConfig = {
  jira: {
    site: 'https://jira.example.org',
    project: 'DEMO',
    statusMapping: {},
    linkTypes: ['Relates', 'Blocks', 'Duplicates'],
  },
};

const cfgPath = join(tmpdir(), `jira-cli-write-common-${process.pid}.json`);
let realFetch: typeof globalThis.fetch;
let logSpy: ReturnType<typeof vi.spyOn>;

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

// ===== default JSON vs --format compact =====

describe('write output contract', () => {
  it('worklog: default = structured JSON { id }, compact = human render (same data)', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true, status: 201, statusText: 'Created', text: async () => JSON.stringify({ id: '55501' }),
    })) as any;

    // 기본(--format 없음): 구조화 JSON
    await worklog({ key: 'DEMO-1', time: '3h', format: 'json' });
    const jsonOut = logSpy.mock.calls[0][0] as string;
    expect(JSON.parse(jsonOut)).toEqual({ id: '55501' });

    logSpy.mockClear();

    // compact: 사람용 렌더(파싱 불가) — 동일 데이터(id) 포함
    await worklog({ key: 'DEMO-1', time: '3h', format: 'compact' });
    const compactOut = logSpy.mock.calls[0][0] as string;
    expect(() => JSON.parse(compactOut)).toThrow();
    expect(compactOut).toContain('55501');
  });

  it('link: default = structured JSON { from, type, to }, compact = human render (same data)', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true, status: 201, statusText: 'Created', text: async () => '',
    })) as any;

    await link({ from: 'DEMO-1', type: 'Blocks', to: 'DEMO-2', format: 'json' });
    const jsonOut = logSpy.mock.calls[0][0] as string;
    expect(JSON.parse(jsonOut)).toEqual({ from: 'DEMO-1', type: 'Blocks', to: 'DEMO-2' });

    logSpy.mockClear();

    await link({ from: 'DEMO-1', type: 'Blocks', to: 'DEMO-2', format: 'compact' });
    const compactOut = logSpy.mock.calls[0][0] as string;
    expect(() => JSON.parse(compactOut)).toThrow();
    expect(compactOut).toContain('DEMO-1');
    expect(compactOut).toContain('Blocks');
    expect(compactOut).toContain('DEMO-2');
  });
});

// ===== HTTP error mapping reused on write paths =====

function httpFetch(status: number, statusText = 'Err') {
  return vi.fn(async () => ({
    ok: false, status, statusText, text: async () => `{"errorMessages":["${statusText}"]}`,
  })) as any;
}

describe('write error mapping reuses client.ts', () => {
  it('worklog on 404 → TICKET_NOT_FOUND', async () => {
    globalThis.fetch = httpFetch(404, 'Not Found');
    await expect(worklog({ key: 'DEMO-404', time: '3h', format: 'json' })).rejects.toMatchObject({
      success: false,
      error: { code: 'TICKET_NOT_FOUND' },
    });
  });

  it('worklog on 401 → AUTH_INVALID', async () => {
    globalThis.fetch = httpFetch(401, 'Unauthorized');
    await expect(worklog({ key: 'DEMO-1', time: '3h', format: 'json' })).rejects.toMatchObject({
      success: false,
      error: { code: 'AUTH_INVALID' },
    });
  });

  it('link on 403 → PERMISSION_DENIED', async () => {
    globalThis.fetch = httpFetch(403, 'Forbidden');
    await expect(link({ from: 'DEMO-1', type: 'Blocks', to: 'DEMO-2', format: 'json' })).rejects.toMatchObject({
      success: false,
      error: { code: 'PERMISSION_DENIED' },
    });
  });

  it('link on 500 → UNKNOWN_ERROR', async () => {
    globalThis.fetch = httpFetch(500, 'Server Error');
    await expect(link({ from: 'DEMO-1', type: 'Blocks', to: 'DEMO-2', format: 'json' })).rejects.toMatchObject({
      success: false,
      error: { code: 'UNKNOWN_ERROR' },
    });
  });

  it('worklog on network failure → NETWORK_ERROR', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as any;
    await expect(worklog({ key: 'DEMO-1', time: '3h', format: 'json' })).rejects.toMatchObject({
      success: false,
      error: { code: 'NETWORK_ERROR' },
    });
  });
});

describe('incomplete write responses', () => {
  it.each(['', '{}', '<html>Login</html>'])('does not emit success or retry for %j', async (body) => {
    const fetchSpy = vi.fn(async () => new Response(body, { status: 201 }));
    globalThis.fetch = fetchSpy;
    await expect(worklog({ key: 'DEMO-1', time: '1h', format: 'json' })).rejects.toMatchObject({
      error: { code: 'UNKNOWN_ERROR' },
    });
    expect(logSpy).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe('write command arguments', () => {
  it.each([
    ['comment', 'DEMO-1', 'first', 'extra'],
    ['worklog', 'DEMO-1', '--time', '1h', '--assignee', 'demo'],
    ['link', 'DEMO-1', 'Blocks', ' '],
    ['transition', 'DEMO-1', 'Done', 'extra'],
    ['create', '--summary', 'Sample', '--type', 'Story', '--parent', ''],
  ])('rejects invalid %s arguments before fetch', async (...args) => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit'); });
    const original = process.argv;
    let main;
    try {
      process.argv = ['node', 'jira', '--help'];
      ({ main } = await import('../src/cli.js'));
    } finally {
      process.argv = original;
    }
    await expect(main(args)).rejects.toThrow('exit');
    expect(JSON.parse(errorSpy.mock.calls[0][0]).error.code).toBe('INVALID_ARGS');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
