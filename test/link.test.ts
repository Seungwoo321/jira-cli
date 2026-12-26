import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { link, resolveLinkType, type LinkOptions } from '../src/commands/link.js';
import { renderLinkCompact } from '../src/render/write-result.js';
import { createIssueLink } from '../src/core/api/issues.js';
import type { JiraConfig } from '../src/core/types.js';

const config: JiraConfig = {
  jira: {
    site: 'https://jira.example.org',
    project: 'DEMO',
    statusMapping: {},
    linkTypes: ['Relates', 'Blocks', 'Duplicates'],
  },
};

// ===== createIssueLink (mocked fetch) — POST /issueLink =====

describe('createIssueLink', () => {
  it('POSTs { type, inwardIssue, outwardIssue } to /issueLink', async () => {
    let calledUrl = '';
    let calledInit: any = null;
    const fetchImpl = (async (url: string, init: any) => {
      calledUrl = url;
      calledInit = init;
      // issueLink 는 201 빈 본문
      return { ok: true, status: 201, statusText: 'Created', text: async () => '' } as any;
    }) as unknown as typeof fetch;

    await createIssueLink(
      'https://jira.example.org',
      { type: { name: 'Blocks' }, inwardIssue: { key: 'DEMO-1' }, outwardIssue: { key: 'DEMO-2' } },
      { email: 'user@example.org', token: 't' },
      fetchImpl
    );

    expect(calledUrl).toBe('https://jira.example.org/rest/api/3/issueLink');
    expect(calledInit.method).toBe('POST');
    expect(JSON.parse(calledInit.body)).toEqual({
      type: { name: 'Blocks' },
      inwardIssue: { key: 'DEMO-1' },
      outwardIssue: { key: 'DEMO-2' },
    });
  });
});

// ===== resolveLinkType (pure) =====

describe('resolveLinkType', () => {
  it('returns the canonical allowlist entry, case-insensitively', () => {
    expect(resolveLinkType('Blocks', config)).toBe('Blocks');
    expect(resolveLinkType('blocks', config)).toBe('Blocks');
    expect(resolveLinkType('RELATES', config)).toBe('Relates');
  });

  it('unknown type → INVALID_ARGS listing valid types in details', () => {
    try {
      resolveLinkType('Foobar', config);
      throw new Error('should have thrown');
    } catch (e: any) {
      expect(e.success).toBe(false);
      expect(e.error.code).toBe('INVALID_ARGS');
      expect(e.error.details).toContain('Relates');
      expect(e.error.details).toContain('Blocks');
      expect(e.error.details).toContain('Duplicates');
    }
  });
});

// ===== link() end-to-end (mocked fetch) =====

describe('link() I/O wrapper', () => {
  const cfgPath = join(tmpdir(), `jira-cli-link-${process.pid}.json`);
  let realFetch: typeof globalThis.fetch;
  let logSpy: ReturnType<typeof vi.spyOn>;

  const baseOpts = (over: Partial<LinkOptions>): LinkOptions => ({
    from: 'DEMO-1',
    type: 'Blocks',
    to: 'DEMO-2',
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

  it('happy path: POST /issueLink with FROM=inward, TO=outward, emits { from, type, to }', async () => {
    let calledUrl = '';
    let calledInit: any = null;
    const fetchSpy = vi.fn(async (url: string, init: any) => {
      calledUrl = url;
      calledInit = init;
      return { ok: true, status: 201, statusText: 'Created', text: async () => '' } as any;
    });
    globalThis.fetch = fetchSpy as any;

    await link(baseOpts({}));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(calledUrl).toBe('https://jira.example.org/rest/api/3/issueLink');
    expect(calledInit.method).toBe('POST');
    expect(JSON.parse(calledInit.body)).toEqual({
      type: { name: 'Blocks' },
      inwardIssue: { key: 'DEMO-1' },
      outwardIssue: { key: 'DEMO-2' },
    });

    const printed = JSON.parse(logSpy.mock.calls[0][0] as string);
    expect(printed).toEqual({ from: 'DEMO-1', type: 'Blocks', to: 'DEMO-2' });
  });

  it('canonicalizes a lowercase type before sending (blocks → Blocks)', async () => {
    let calledInit: any = null;
    const fetchSpy = vi.fn(async (_url: string, init: any) => {
      calledInit = init;
      return { ok: true, status: 201, statusText: 'Created', text: async () => '' } as any;
    });
    globalThis.fetch = fetchSpy as any;

    await link(baseOpts({ type: 'blocks' }));

    expect(JSON.parse(calledInit.body).type).toEqual({ name: 'Blocks' });
    expect(JSON.parse(logSpy.mock.calls[0][0] as string).type).toBe('Blocks');
  });

  it('unknown type → INVALID_ARGS BEFORE any fetch, valid types in details', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as any;

    await expect(link(baseOpts({ type: 'Foobar' }))).rejects.toMatchObject({
      success: false,
      error: { code: 'INVALID_ARGS', details: expect.stringContaining('Blocks') },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

// ===== renderLinkCompact =====

describe('renderLinkCompact', () => {
  it('renders the directional link in human-readable form (not JSON)', () => {
    const text = renderLinkCompact({ from: 'DEMO-1', type: 'Blocks', to: 'DEMO-2' });
    expect(text).toContain('DEMO-1');
    expect(text).toContain('Blocks');
    expect(text).toContain('DEMO-2');
    expect(() => JSON.parse(text)).toThrow();
  });
});
