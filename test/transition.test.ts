import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  resolveTransition,
  resolveTransitionCandidates,
  transition,
  type TransitionOptions,
} from '../src/commands/transition.js';
import { renderTransitionCompact } from '../src/render/write-result.js';
import { getTransitions, doTransition } from '../src/core/api/issues.js';
import { isJiraError } from '../src/core/errors.js';
import type { JiraConfig, JiraTransition } from '../src/core/types.js';

/**
 * account-agnostic config: 상태명/전환명은 전부 config 에서.
 * - statusTransitions: done → "완료" (전환명 직접 해석 경로 map hit)
 * - statusMapping: done 그룹에 "완료"/"Done"… (map miss 시 상태명 fallback 경로)
 */
const config: JiraConfig = {
  jira: {
    site: 'https://jira.example.org',
    project: 'DEMO',
    statusMapping: {
      todo: ['To Do', '해야 할 일'],
      in_progress: ['In Progress', '진행중'],
      done: ['Done', '완료', 'Closed'],
    },
    statusTransitions: {
      done: '완료',
    },
  },
};

/** statusTransitions 가 없는 config — statusMapping 정규화 fallback 경로 검증용. */
const configNoTransitions: JiraConfig = {
  jira: {
    site: 'https://jira.example.org',
    project: 'DEMO',
    statusMapping: {
      done: ['Done', '완료', 'Closed'],
      in_progress: ['In Progress', '진행중'],
    },
  },
};

/** 픽스처: 대상 상태로 가는 전환이 존재(name="완료"). */
const transitionsWithDone: JiraTransition[] = [
  { id: '11', name: 'In Progress', to: { id: '3', name: 'In Progress', statusCategory: { id: 4, key: 'indeterminate', name: 'In Progress' } } },
  { id: '31', name: '완료' },
];

/** to.name 만으로 매칭되는 픽스처(전환명 != 상태명). */
const transitionsByToName: JiraTransition[] = [
  { id: '41', name: 'Ship it', to: { id: '5', name: 'Done', statusCategory: { id: 3, key: 'done', name: 'Done' } } },
];

/** 픽스처: 대상 상태로 가는 전환이 없음. */
const transitionsNoDone: JiraTransition[] = [
  { id: '11', name: 'In Progress', to: { id: '3', name: 'In Progress', statusCategory: { id: 4, key: 'indeterminate', name: 'In Progress' } } },
  { id: '21', name: 'To Do', to: { id: '1', name: 'To Do', statusCategory: { id: 2, key: 'new', name: 'To Do' } } },
];

// ===== resolveTransitionCandidates (순수) — 후보 해석 두 경로 =====

describe('resolveTransitionCandidates', () => {
  it('resolves target via statusTransitions map (status→transition-name) — map hit', () => {
    // "done" → statusTransitions["done"] = "완료" 가 후보에 포함.
    const cands = resolveTransitionCandidates('done', config);
    expect(cands).toContain('완료');
  });

  it('resolves target via status group into a transition name', () => {
    // "완료" 는 statusMapping done 그룹으로 해석 → statusTransitions["done"]="완료" 수집.
    const cands = resolveTransitionCandidates('완료', config);
    expect(cands).toContain('완료');
  });

  it('falls back to statusMapping status-name candidates when no statusTransitions', () => {
    // statusTransitions 없음 → done 그룹의 상태명 후보(Done/완료/Closed)로 매칭.
    const cands = resolveTransitionCandidates('done', configNoTransitions);
    expect(cands).toEqual(expect.arrayContaining(['Done', '완료', 'Closed']));
  });
});

// ===== resolveTransition (순수) — 픽스처 매칭 =====

describe('resolveTransition', () => {
  it('never treats a negated or partial name as a write target', () => {
    const negative = { id: '1', name: 'Not Done' };
    const positive = { id: '2', name: 'Done' };
    expect(resolveTransition([negative], 'Done', config)).toBeNull();
    expect(resolveTransition([positive], 'Not Done', config)).toBeNull();
    expect(resolveTransition([negative, positive], 'Done', config)).toBe('2');
    expect(resolveTransition([positive, ...transitionsByToName], 'Done', config)).toBeNull();
  });

  it('prefers an explicit destination over a configured alias', () => {
    const available = [...transitionsByToName, ...transitionsWithDone];
    expect(resolveTransition(available, 'done', config)).toBe('41');
    const closed = { id: '99', name: 'Closed' };
    expect(resolveTransition([...available, closed], 'Closed', config)).toBe('99');
    expect(resolveTransition([closed, ...available], 'Closed', config)).toBe('99');
  });

  it('prefers an exact action and rejects all partial matches', () => {
    const actions = [{ id: '1', name: 'Review draft' }, { id: '2', name: 'Review final' }];
    expect(resolveTransition(actions, 'Review', config)).toBeNull();
    expect(resolveTransition([...actions, { id: '3', name: 'Review' }], 'review', config)).toBe('3');
    expect(resolveTransition(actions.slice(0, 1), 'review', config)).toBeNull();
  });

  it('matches the transition by name via statusTransitions map hit → id "31"', () => {
    expect(resolveTransition(transitionsWithDone, '완료', config)).toBe('31');
    expect(resolveTransition(transitionsWithDone, 'done', config)).toBe('31');
  });

  it('matches by statusMapping fallback (to.name exact match) → id "41"', () => {
    // "완료" → done 그룹 상태명 후보(Done/완료/Closed) → 전환 to.name="Done" 매칭.
    expect(resolveTransition(transitionsByToName, '완료', configNoTransitions)).toBe('41');
  });

  it('returns null when no available transition reaches the target', () => {
    expect(resolveTransition(transitionsNoDone, 'done', config)).toBeNull();
    expect(resolveTransition(transitionsNoDone, '완료', config)).toBeNull();
  });
});

// ===== getTransitions / doTransition (mocked fetch) =====

describe('getTransitions', () => {
  it('GETs /issue/{key}/transitions and unwraps the transitions array', async () => {
    let calledUrl = '';
    let calledMethod = '';
    const fetchImpl = (async (url: string, init: any) => {
      calledUrl = url;
      calledMethod = init.method;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => JSON.stringify({ transitions: transitionsWithDone }),
      } as any;
    }) as unknown as typeof fetch;

    const res = await getTransitions('https://jira.example.org', 'DEMO-1', { email: 'user@example.org', token: 't' }, fetchImpl);
    expect(res).toEqual(transitionsWithDone);
    expect(calledUrl).toBe('https://jira.example.org/rest/api/3/issue/DEMO-1/transitions');
    expect(calledMethod).toBe('GET');
  });
});

describe('doTransition', () => {
  it('POSTs { transition: { id } } to /issue/{key}/transitions', async () => {
    let calledUrl = '';
    let calledInit: any = null;
    const fetchImpl = (async (url: string, init: any) => {
      calledUrl = url;
      calledInit = init;
      return { ok: true, status: 204, statusText: 'No Content', text: async () => '' } as any;
    }) as unknown as typeof fetch;

    await doTransition('https://jira.example.org', 'DEMO-1', '31', { email: 'user@example.org', token: 't' }, fetchImpl);

    expect(calledUrl).toBe('https://jira.example.org/rest/api/3/issue/DEMO-1/transitions');
    expect(calledInit.method).toBe('POST');
    expect(JSON.parse(calledInit.body)).toEqual({ transition: { id: '31' } });
  });
});

// ===== transition() end-to-end (mocked fetch) =====

describe('transition() I/O wrapper', () => {
  const cfgPath = join(tmpdir(), `jira-cli-transition-${process.pid}.json`);
  let realFetch: typeof globalThis.fetch;
  let logSpy: ReturnType<typeof vi.spyOn>;

  const baseOpts = (over: Partial<TransitionOptions>): TransitionOptions => ({
    key: 'DEMO-1',
    target: '완료',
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

  it('happy path: GET transitions → POST doTransition → emits { key, status }', async () => {
    const bodies: any[] = [];
    const fetchSpy = vi.fn(async (_url: string, init: any) => {
      const method = init?.method ?? 'GET';
      bodies.push({ url: _url, method, body: init?.body });
      if (method === 'GET') {
        return { ok: true, status: 200, statusText: 'OK', text: async () => JSON.stringify({ transitions: transitionsWithDone }) } as any;
      }
      return { ok: true, status: 204, statusText: 'No Content', text: async () => '' } as any;
    });
    globalThis.fetch = fetchSpy as any;

    await transition(baseOpts({}));

    // GET 이어서 POST — 정확히 2콜.
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(bodies[0].method).toBe('GET');
    expect(bodies[1].method).toBe('POST');
    expect(bodies[1].url).toBe('https://jira.example.org/rest/api/3/issue/DEMO-1/transitions');
    expect(JSON.parse(bodies[1].body)).toEqual({ transition: { id: '31' } });

    const printed = JSON.parse(logSpy.mock.calls[0][0] as string);
    expect(printed).toEqual({ key: 'DEMO-1', status: '완료' });
  });

  it('INVALID_TRANSITION: no matching transition → doTransition NOT called, available names in details', async () => {
    let postCount = 0;
    const fetchSpy = vi.fn(async (_url: string, init: any) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') {
        return { ok: true, status: 200, statusText: 'OK', text: async () => JSON.stringify({ transitions: transitionsNoDone }) } as any;
      }
      postCount++;
      return { ok: true, status: 204, statusText: 'No Content', text: async () => '' } as any;
    });
    globalThis.fetch = fetchSpy as any;

    let thrown: any;
    try {
      await transition(baseOpts({ target: 'done' }));
      expect.unreachable('should have thrown INVALID_TRANSITION');
    } catch (err) {
      thrown = err;
    }

    expect(isJiraError(thrown)).toBe(true);
    expect(thrown.error.code).toBe('INVALID_TRANSITION');
    // 가용 전이 목록이 details 로 안내되어야 한다.
    expect(thrown.error.details).toContain('In Progress');
    expect(thrown.error.details).toContain('To Do');
    // doTransition(POST 쓰기)은 호출되지 않았다.
    expect(postCount).toBe(0);
    // GET 만 발생.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

// ===== renderTransitionCompact =====

describe('renderTransitionCompact', () => {
  it('renders key + status in human-readable form (not JSON)', () => {
    const text = renderTransitionCompact({ key: 'DEMO-1', status: '완료' });
    expect(text).toContain('DEMO-1');
    expect(text).toContain('완료');
    expect(() => JSON.parse(text)).toThrow();
  });
});
