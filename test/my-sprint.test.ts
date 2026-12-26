import { describe, it, expect } from 'vitest';
import { runMySprint, type MySprintDeps } from '../src/commands/my-sprint.js';
import { renderMySprint } from '../src/render/my-sprint.js';
import type { JiraConfig, JiraIssue } from '../src/core/types.js';

const config: JiraConfig = {
  jira: {
    site: 'https://jira.example.org',
    project: 'DEMO',
    fields: { mapping: { sprint: 'customfield_10007' } },
    statusMapping: {},
  },
  team: {
    members: [{ name: '예제하나', aliases: ['sampleone'], jira: '예제하나', accountId: 'acc-1' }],
  },
};

type Cat = 'new' | 'indeterminate' | 'done';

function issue(
  key: string,
  opts: {
    summary?: string;
    type?: string;
    cat?: Cat;
    priority?: string;
    updated?: string;
    assigneeId?: string | null;
    sprints?: Array<{ id: number; name: string; state: string; startDate?: string }>;
  } = {}
): JiraIssue {
  const cat = opts.cat ?? 'indeterminate';
  const catName = cat === 'done' ? 'Done' : cat === 'new' ? 'To Do' : 'In Progress';
  return {
    id: key.replace(/\D/g, ''),
    key,
    self: '',
    fields: {
      summary: opts.summary ?? key,
      status: { id: '1', name: catName, statusCategory: { id: 1, key: cat, name: catName } },
      assignee:
        opts.assigneeId == null ? null : { accountId: opts.assigneeId, displayName: 'Raw' },
      reporter: null,
      issuetype: { id: '1', name: opts.type ?? 'Story', subtask: false },
      priority: opts.priority ? { id: '2', name: opts.priority } : undefined,
      created: '',
      updated: opts.updated ?? '2026-07-01T00:00:00.000Z',
      customfield_10007: opts.sprints ?? null,
    } as unknown as JiraIssue['fields'],
  };
}

interface Buckets {
  gate?: JiraIssue[];
  current?: JiraIssue[];
  carryover?: JiraIssue[];
}

/** JQL 로 버킷을 라우팅하고 발행된 JQL 을 순서대로 기록하는 가짜 search. */
function routingSearch(buckets: Buckets): {
  search: MySprintDeps['search'];
  jqls: string[];
} {
  const jqls: string[] = [];
  const search: MySprintDeps['search'] = async (jql) => {
    jqls.push(jql);
    if (jql.includes('sprint in openSprints()') && jql.startsWith('project =')) {
      return buckets.gate ?? [];
    }
    if (jql.includes('sprint in closedSprints()')) return buckets.carryover ?? [];
    if (jql.includes('sprint in openSprints()')) return buckets.current ?? [];
    return [];
  };
  return { search, jqls };
}

// ── Fixtures ──────────────────────────────────────────────────────────
const gateActive = issue('DEMO-1', {
  sprints: [
    { id: 4, name: 'Sprint 4', state: 'closed', startDate: '2026-06-01' },
    { id: 5, name: 'Sprint 5', state: 'active', startDate: '2026-07-01' },
  ],
});

// current (open sprint): DEMO-1 신규, DEMO-2 는 이월(closed 에도 있음)
const cur1 = issue('DEMO-1', { summary: 'Fresh work', cat: 'indeterminate', priority: 'High' });
const cur2 = issue('DEMO-2', { summary: 'Rolled over', cat: 'new', priority: 'Medium' });
// carryover (closed sprint, not done): DEMO-2(현재에도 있음=실제 이월), DEMO-9(현재엔 없음=드롭)
const carry2 = issue('DEMO-2', {
  summary: 'Rolled over',
  cat: 'new',
  updated: '2026-07-05T00:00:00.000Z',
});
const carry9 = issue('DEMO-9', {
  summary: 'Dropped from closed sprint',
  cat: 'indeterminate',
  updated: '2026-07-02T00:00:00.000Z',
});

function activeBuckets(): Buckets {
  return { gate: [gateActive], current: [cur1, cur2], carryover: [carry2, carry9] };
}

describe('runMySprint — 3-step orchestration (active sprint present)', () => {
  it('issues the active gate, current, and carryover JQLs in order', async () => {
    const { search, jqls } = routingSearch(activeBuckets());
    const out = await runMySprint({ search, config });

    expect(out.query.jqls).toEqual(jqls); // echoed = actually issued
    expect(jqls).toEqual([
      'project = DEMO AND sprint in openSprints()',
      'assignee = currentUser() AND sprint in openSprints() ORDER BY status ASC, priority DESC',
      'assignee = currentUser() AND sprint in closedSprints() AND statusCategory != Done ORDER BY updated DESC',
    ]);
  });

  it('resolves the active sprint from openSprints() gate via the config field', async () => {
    const { search } = routingSearch(activeBuckets());
    const out = await runMySprint({ search, config });
    expect(out.activeSprint?.name).toBe('Sprint 5');
    expect(out.activeSprint?.state).toBe('active');
    expect(out.diagnostic).toBeNull();
  });

  it('marks the current ∩ carryover intersection as carried', async () => {
    const { search } = routingSearch(activeBuckets());
    const out = await runMySprint({ search, config });

    expect(out.carriedKeys).toEqual(['DEMO-2']);
    // current: DEMO-1 fresh (not carried), DEMO-2 carried
    expect(out.current.find((r) => r.key === 'DEMO-1')?.carriedOver).toBe(false);
    expect(out.current.find((r) => r.key === 'DEMO-2')?.carriedOver).toBe(true);
    // carryover: DEMO-2 still in current (carried), DEMO-9 dropped (not in current)
    expect(out.carryover.find((r) => r.key === 'DEMO-2')?.carriedOver).toBe(true);
    expect(out.carryover.find((r) => r.key === 'DEMO-9')?.carriedOver).toBe(false);
  });

  it('produces the normalized { activeSprint, current[], carryover[] } shape', async () => {
    const { search } = routingSearch(activeBuckets());
    const out = await runMySprint({ search, config });

    expect(out.current.map((r) => r.key)).toEqual(['DEMO-1', 'DEMO-2']);
    expect(out.carryover.map((r) => r.key)).toEqual(['DEMO-2', 'DEMO-9']);
    // rows are normalized (no raw Jira envelope) and resolve assignee via team.members
    const row = out.current[0];
    expect(row).toMatchObject({
      key: 'DEMO-1',
      summary: 'Fresh work',
      status: 'In Progress',
      statusCategory: 'In Progress',
      statusCategoryKey: 'indeterminate',
      priority: 'High',
      carriedOver: false,
    });
    expect(row).not.toHaveProperty('fields');
  });

  it('renders a human section view marking carried items', async () => {
    const { search } = routingSearch(activeBuckets());
    const out = await runMySprint({ search, config });
    const text = renderMySprint(out);

    expect(text).toContain('# Active sprint: Sprint 5');
    expect(text).toContain('## Current (2)');
    expect(text).toContain('## Carryover (2)');
    expect(text).toContain('DEMO-2 [To Do] (Medium) [carryover] Rolled over');
    expect(text).toContain('DEMO-2 [To Do] [in current sprint] Rolled over');
    expect(() => JSON.parse(text)).toThrow(); // human view, not JSON
  });
});

describe('runMySprint — no active sprint', () => {
  it('terminates with empty current/carryover + diagnostic when the gate finds none', async () => {
    const { search, jqls } = routingSearch({ gate: [] });
    const out = await runMySprint({ search, config });

    expect(out.activeSprint).toBeNull();
    expect(out.current).toEqual([]);
    expect(out.carryover).toEqual([]);
    expect(out.carriedKeys).toEqual([]);
    expect(out.diagnostic).toBeTruthy();
    // only the active gate is issued — current/carryover are skipped
    expect(jqls).toEqual(['project = DEMO AND sprint in openSprints()']);
  });

  it('treats a gate that returns only future (non-active) sprints as no active sprint', async () => {
    const gateFuture = issue('DEMO-1', {
      sprints: [{ id: 6, name: 'Sprint 6', state: 'future', startDate: '2026-08-01' }],
    });
    const { search, jqls } = routingSearch({ gate: [gateFuture] });
    const out = await runMySprint({ search, config });

    expect(out.activeSprint).toBeNull();
    expect(jqls).toHaveLength(1);
  });

  it('renders the no-active-sprint diagnostic line', async () => {
    const { search } = routingSearch({ gate: [] });
    const out = await runMySprint({ search, config });
    const text = renderMySprint(out);
    expect(text).toContain('# No active sprint');
    expect(text).toContain('!');
  });
});

describe('runMySprint — account-agnostic (no hardcoded sprint id/name)', () => {
  it('reports no active sprint when the sprint field is not configured', async () => {
    const noFieldConfig: JiraConfig = {
      jira: { site: config.jira.site, project: 'DEMO', statusMapping: {} },
    };
    const { search, jqls } = routingSearch({ gate: [gateActive] });
    const out = await runMySprint({ search, config: noFieldConfig });

    // gate is still issued (openSprints() is a built-in JQL fn) but the active
    // sprint can't be resolved without a mapped field →  diagnostic.
    expect(out.activeSprint).toBeNull();
    expect(out.diagnostic).toContain('config.jira.fields.mapping.sprint');
    expect(jqls).toEqual(['project = DEMO AND sprint in openSprints()']);
  });
});
