import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildCreateFields, create, type CreateOptions } from '../src/commands/create.js';
import { renderCreateCompact } from '../src/render/create.js';
import { createIssue } from '../src/core/api/issues.js';
import { resolvePriorityId } from '../src/core/priority.js';
import { isJiraError } from '../src/core/errors.js';
import type { JiraConfig } from '../src/core/types.js';

/** account-agnostic 검증용 config: project/site/priorities/epicLink/members 모두 config 에서. */
const config: JiraConfig = {
  jira: {
    site: 'https://jira.example.org',
    project: 'DEMO',
    statusMapping: {},
    priorities: { Highest: '1', High: '2', Medium: '3', Urgent: '1' },
    fields: { mapping: { epicLink: 'customfield_10014' } },
  },
  team: {
    members: [{ name: '홍길동', aliases: ['gildong'], jira: '홍길동', accountId: 'ACC-1' }],
  },
};

/** epicLink 매핑이 없는 config (CONFIG_ERROR 경로). */
const configNoEpic: JiraConfig = {
  jira: {
    site: 'https://jira.example.org',
    project: 'DEMO',
    statusMapping: {},
    fields: { mapping: {} },
  },
};

const baseOpts = (over: Partial<CreateOptions>): CreateOptions => ({
  type: '작업',
  summary: 'S',
  format: 'json',
  ...over,
});

// ===== buildCreateFields (순수 함수) — POST 본문 fields 조립 =====

describe('buildCreateFields', () => {
  // project.key/issuetype.name/summary/description=markdownToAdf.
  it('assembles project/issuetype/summary and ADF description', () => {
    const fields = buildCreateFields(
      baseOpts({ summary: '샘플 문서 만들기', description: '# 예시\n\n문서 초안.' }),
      config
    );
    expect(fields.project).toEqual({ key: 'DEMO' });
    expect(fields.issuetype).toEqual({ name: '작업' });
    expect(fields.summary).toBe('샘플 문서 만들기');

    const adf = fields.description as any;
    expect(adf.type).toBe('doc');
    expect(adf.content[0]).toEqual({
      type: 'heading',
      attrs: { level: 1 },
      content: [{ type: 'text', text: '예시' }],
    });
    expect(adf.content[1].type).toBe('paragraph');
    expect(adf.content[1].content[0].text).toBe('문서 초안.');
  });

  it('omits description when --description not given', () => {
    const fields = buildCreateFields(baseOpts({}), config);
    expect(fields).not.toHaveProperty('description');
  });

  // labels passed through as-is; priority name -> id via config.jira.priorities.
  it('merges labels as-is and resolves priority name -> id', () => {
    const fields = buildCreateFields(
      baseOpts({ labels: ['sample:ui', 'sample:v'], priority: 'Urgent' }),
      config
    );
    expect(fields.labels).toEqual(['sample:ui', 'sample:v']);
    expect(fields.priority).toEqual({ id: '1' }); // Urgent -> "1"
  });

  it('omits labels when empty and priority when not given', () => {
    const fields = buildCreateFields(baseOpts({ labels: [] }), config);
    expect(fields).not.toHaveProperty('labels');
    expect(fields).not.toHaveProperty('priority');
  });

  // subtask parent + issuetype name.
  it('sets parent.key and subtask issuetype', () => {
    const fields = buildCreateFields(
      baseOpts({ type: '하위 작업', summary: '[DEMO] 예제 문서 수정', parent: 'DEMO-100' }),
      config
    );
    expect(fields.parent).toEqual({ key: 'DEMO-100' });
    expect(fields.issuetype).toEqual({ name: '하위 작업' });
  });

  // epic link injected under the mapped custom-field id.
  it('injects epic link under config.jira.fields.mapping.epicLink id', () => {
    const fields = buildCreateFields(baseOpts({ type: '스토리', epic: 'DEMO-50' }), config);
    expect(fields['customfield_10014']).toBe('DEMO-50');
  });

  // --epic given but mapping absent -> CONFIG_ERROR (no network).
  it('throws CONFIG_ERROR when --epic given but epicLink mapping absent', () => {
    try {
      buildCreateFields(baseOpts({ type: '스토리', epic: 'DEMO-50' }), configNoEpic);
      expect.unreachable('should have thrown CONFIG_ERROR');
    } catch (err) {
      expect(isJiraError(err)).toBe(true);
      expect((err as any).error.code).toBe('CONFIG_ERROR');
    }
  });

  // assignee resolved via findTeamMember -> assignee.accountId.
  it('resolves assignee via team.members to accountId', () => {
    const fields = buildCreateFields(baseOpts({ assignee: '홍길동' }), config);
    expect(fields.assignee).toEqual({ accountId: 'ACC-1' });
  });

  it('resolves assignee by alias too', () => {
    const fields = buildCreateFields(baseOpts({ assignee: 'gildong' }), config);
    expect(fields.assignee).toEqual({ accountId: 'ACC-1' });
  });

  // unknown assignee -> ASSIGNEE_NOT_FOUND (no network).
  it('throws ASSIGNEE_NOT_FOUND for an unknown assignee', () => {
    try {
      buildCreateFields(baseOpts({ assignee: '없는사람' }), config);
      expect.unreachable('should have thrown ASSIGNEE_NOT_FOUND');
    } catch (err) {
      expect(isJiraError(err)).toBe(true);
      expect((err as any).error.code).toBe('ASSIGNEE_NOT_FOUND');
    }
  });
});

// ===== resolvePriorityId (순수) =====

describe('resolvePriorityId', () => {
  it('does not resolve inherited object properties as priority IDs', () => {
    expect(() => resolvePriorityId('constructor', config)).toThrow();
  });

  it('resolves case-insensitively', () => {
    expect(resolvePriorityId('high', config)).toBe('2');
  });
  it('throws CONFIG_ERROR when priorities map absent', () => {
    try {
      resolvePriorityId('High', configNoEpic);
      expect.unreachable('should have thrown');
    } catch (err) {
      expect((err as any).error.code).toBe('CONFIG_ERROR');
    }
  });
  it('throws CONFIG_ERROR for an unknown priority name', () => {
    try {
      resolvePriorityId('Nope', config);
      expect.unreachable('should have thrown');
    } catch (err) {
      expect((err as any).error.code).toBe('CONFIG_ERROR');
    }
  });
});

// ===== createIssue (mocked fetch) — POST /rest/api/3/issue =====

describe('createIssue', () => {
  it('POSTs { fields } to /rest/api/3/issue and returns { id, key }', async () => {
    let calledUrl = '';
    let calledInit: any = null;
    const fetchImpl = (async (url: string, init: any) => {
      calledUrl = url;
      calledInit = init;
      return {
        ok: true,
        status: 201,
        statusText: 'Created',
        text: async () => JSON.stringify({ id: '10050', key: 'DEMO-201', self: 's' }),
      } as any;
    }) as unknown as typeof fetch;

    const fields = { project: { key: 'DEMO' }, issuetype: { name: '작업' }, summary: 'S' };
    const res = await createIssue('https://jira.example.org', fields, { email: 'user@example.org', token: 't' }, fetchImpl);

    expect(res).toEqual({ id: '10050', key: 'DEMO-201' });
    expect(calledUrl).toBe('https://jira.example.org/rest/api/3/issue');
    expect(calledInit.method).toBe('POST');
    expect(JSON.parse(calledInit.body)).toEqual({ fields });
  });
});

// ===== create() end-to-end — 실제 short-circuit(no fetch) 증명 =====

describe('create() I/O wrapper', () => {
  const cfgWith = join(tmpdir(), `jira-cli-create-with-${process.pid}.json`);
  const cfgNoEpic = join(tmpdir(), `jira-cli-create-noepic-${process.pid}.json`);
  let realFetch: typeof globalThis.fetch;
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(() => {
    writeFileSync(cfgWith, JSON.stringify(config));
    writeFileSync(cfgNoEpic, JSON.stringify(configNoEpic));
  });
  afterAll(() => {
    rmSync(cfgWith, { force: true });
    rmSync(cfgNoEpic, { force: true });
  });

  beforeEach(() => {
    realFetch = globalThis.fetch;
    vi.stubEnv('JIRA_EMAIL', 'user@example.org');
    vi.stubEnv('JIRA_API_TOKEN', 't');
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllEnvs();
    logSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it('refuses a blank summary before making any request', async () => {
    vi.stubEnv('JIRA_CLI_CONFIG', cfgWith);
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;
    await expect(create(baseOpts({ summary: '   ' }))).rejects.toMatchObject({
      error: { code: 'INVALID_ARGS' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('happy path: creates and emits structured { key, url }', async () => {
    vi.stubEnv('JIRA_CLI_CONFIG', cfgWith);
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      status: 201,
      statusText: 'Created',
      text: async () => JSON.stringify({ id: '10050', key: 'DEMO-201', self: 's' }),
    })) as any;
    globalThis.fetch = fetchSpy;

    await create(baseOpts({ summary: 'S', labels: ['x'], priority: 'High', assignee: '홍길동' }));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const printed = JSON.parse(logSpy.mock.calls[0][0] as string);
    expect(printed).toEqual({ key: 'DEMO-201', url: 'https://jira.example.org/browse/DEMO-201' });
  });

  it('ASSIGNEE_NOT_FOUND short-circuits BEFORE any fetch', async () => {
    vi.stubEnv('JIRA_CLI_CONFIG', cfgWith);
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as any;

    await expect(create(baseOpts({ assignee: '없는사람' }))).rejects.toMatchObject({
      success: false,
      error: { code: 'ASSIGNEE_NOT_FOUND' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('epic-mapping-absent CONFIG_ERROR short-circuits BEFORE any fetch', async () => {
    vi.stubEnv('JIRA_CLI_CONFIG', cfgNoEpic);
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as any;

    await expect(create(baseOpts({ type: '스토리', epic: 'DEMO-50' }))).rejects.toMatchObject({
      success: false,
      error: { code: 'CONFIG_ERROR' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

// ===== renderCreateCompact =====

describe('renderCreateCompact', () => {
  it('renders key + url in human-readable form (not JSON)', () => {
    const text = renderCreateCompact({ key: 'DEMO-201', url: 'https://jira.example.org/browse/DEMO-201' });
    expect(text).toContain('DEMO-201');
    expect(text).toContain('https://jira.example.org/browse/DEMO-201');
    expect(() => JSON.parse(text)).toThrow();
  });
});
