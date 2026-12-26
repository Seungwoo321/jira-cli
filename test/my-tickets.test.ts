import { describe, it, expect } from 'vitest';
import { runMyTickets, type MyTicketsDeps } from '../src/commands/my-tickets.js';
import { renderMyTickets } from '../src/render/my-tickets.js';
import { createError } from '../src/core/errors.js';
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

const TODAY = new Date('2026-07-13T00:00:00.000Z');

type Cat = 'new' | 'indeterminate' | 'done';

function issue(
  key: string,
  opts: {
    summary?: string;
    type?: string;
    cat?: Cat;
    assigneeId?: string | null;
    parent?: { key: string; summary: string };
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
        opts.assigneeId === undefined
          ? null
          : opts.assigneeId === null
            ? null
            : { accountId: opts.assigneeId, displayName: 'Raw' },
      reporter: null,
      issuetype: { id: '1', name: opts.type ?? 'Story', subtask: opts.type === 'Subtask' },
      created: '',
      updated: '',
      ...(opts.parent
        ? { parent: { key: opts.parent.key, fields: { summary: opts.parent.summary } } }
        : {}),
      customfield_10007: opts.sprints ?? null,
    } as unknown as JiraIssue['fields'],
  };
}

interface Buckets {
  detect5?: JiraIssue[];
  detect20?: JiraIssue[];
  myItems?: JiraIssue[];
  sprintIssues?: JiraIssue[];
  mySubtasks?: JiraIssue[];
  qa?: JiraIssue[] | 'throw';
  unassigned?: JiraIssue[];
}

/** JQL 로 버킷을 라우팅하고 발행된 JQL 을 순서대로 기록하는 가짜 search. */
function routingSearch(buckets: Buckets): {
  search: MyTicketsDeps['search'];
  jqls: string[];
} {
  const jqls: string[] = [];
  const search: MyTicketsDeps['search'] = async (jql, _fields, maxResults) => {
    jqls.push(jql);
    if (jql.includes('parent in (')) return buckets.mySubtasks ?? [];
    if (jql.includes('assignee is EMPTY')) return buckets.unassigned ?? [];
    if (jql.includes('sprint in ("QA Backlog")')) {
      if (buckets.qa === 'throw') {
        throw createError('UNKNOWN_ERROR', "Sprint 'QA Backlog' does not exist");
      }
      return buckets.qa ?? [];
    }
    if (jql.startsWith('project = DEMO ORDER BY updated DESC')) {
      return maxResults >= 20 ? (buckets.detect20 ?? []) : (buckets.detect5 ?? []);
    }
    if (jql.includes('assignee = currentUser()')) return buckets.myItems ?? [];
    return buckets.sprintIssues ?? [];
  };
  return { search, jqls };
}

// ── Fixtures: active sprint "Sprint 5" ────────────────────────────────
const detectActive = issue('DEMO-1', {
  sprints: [{ id: 5, name: 'Sprint 5', state: 'active', startDate: '2026-07-01' }],
});
const demo1 = issue('DEMO-1', { summary: 'Parent story', type: 'Story', assigneeId: 'acc-1' });
const demo9 = issue('DEMO-9', { summary: 'Independent task', type: 'Task', assigneeId: 'acc-1' });
const demo2 = issue('DEMO-2', {
  summary: 'Subtask A',
  type: 'Subtask',
  assigneeId: 'acc-1',
  cat: 'indeterminate',
  parent: { key: 'DEMO-1', summary: 'Parent story' },
});
const demo3done = issue('DEMO-3', {
  summary: 'Subtask B',
  type: 'Subtask',
  assigneeId: 'acc-1',
  cat: 'done',
  parent: { key: 'DEMO-1', summary: 'Parent story' },
});
const demo50 = issue('DEMO-50', { summary: 'Unassigned bug', type: 'Bug', assigneeId: null });
const demo100 = issue('DEMO-100', {
  summary: 'QA bug in progress',
  type: 'Bug',
  assigneeId: 'acc-1',
  cat: 'indeterminate',
});
const demo101 = issue('DEMO-101', {
  summary: 'QA bug to do',
  type: 'Bug',
  assigneeId: 'acc-1',
  cat: 'new',
});

function activeBuckets(): Buckets {
  return {
    detect5: [detectActive],
    myItems: [demo1, demo9], // DEMO-1 becomes a parent, DEMO-9 stays a leaf
    sprintIssues: [demo1, demo9], // parentKeys DEMO-1, DEMO-9
    mySubtasks: [demo2, demo3done],
    qa: [demo100, demo101],
    unassigned: [demo50],
  };
}

describe('runMyTickets — 6-step orchestration (active, "Sprint 5")', () => {
  it('issues the 6 JQLs in order with account-agnostic clauses', async () => {
    const { search, jqls } = routingSearch(activeBuckets());
    const out = await runMyTickets({ search, config, today: TODAY });

    expect(out.query.jqls).toEqual(jqls); // echoed = actually issued
    expect(jqls).toEqual([
      'project = DEMO ORDER BY updated DESC',
      'sprint in ("Sprint 5") AND assignee = currentUser() ORDER BY status ASC',
      'sprint in ("Sprint 5") ORDER BY status ASC',
      'parent in (DEMO-1, DEMO-9) AND assignee = currentUser() ORDER BY parent ASC, status ASC',
      'sprint in ("QA Backlog") AND assignee = currentUser()',
      'sprint in ("Sprint 5") AND assignee is EMPTY ORDER BY created DESC',
    ]);
  });

  it('detects the sprint via the config field and reports sprintMode=active', async () => {
    const { search } = routingSearch(activeBuckets());
    const out = await runMyTickets({ search, config, today: TODAY });
    expect(out.sprintMode).toBe('active');
    expect(out.sprints.map((s) => s.name)).toEqual(['Sprint 5']);
  });

  it('assembles the tree: parent rollup + independent leaf', async () => {
    const { search } = routingSearch(activeBuckets());
    const out = await runMyTickets({ search, config, today: TODAY });

    expect(out.tree.parents).toHaveLength(1);
    const parent = out.tree.parents[0];
    expect(parent.key).toBe('DEMO-1');
    expect(parent.total).toBe(2); // done counted
    expect(parent.done_cnt).toBe(1);
    expect(parent.children.map((c) => c.key)).toEqual(['DEMO-2']); // done excluded from display
    expect(out.tree.leaves.map((l) => l.key)).toEqual(['DEMO-9']);
  });

  it('splits the QA backlog into In Progress / To Do', async () => {
    const { search } = routingSearch(activeBuckets());
    const out = await runMyTickets({ search, config, today: TODAY });
    expect(out.qaBacklog?.inProgress.map((r) => r.key)).toEqual(['DEMO-100']);
    expect(out.qaBacklog?.toDo.map((r) => r.key)).toEqual(['DEMO-101']);
  });

  it('renders the unassigned reference section', async () => {
    const { search } = routingSearch(activeBuckets());
    const out = await runMyTickets({ search, config, today: TODAY });
    expect(out.unassigned.map((r) => r.key)).toEqual(['DEMO-50']);
    const text = renderMyTickets(out);
    expect(text).toContain('# Active sprint: Sprint 5');
    expect(text).toContain('DEMO-1');
    expect(text).toContain('Unassigned (reference)');
    expect(() => JSON.parse(text)).toThrow(); // human tree, not JSON
  });
});

describe('runMyTickets — QA backlog silently skipped when the sprint does not exist', () => {
  it('sets qaBacklog=null and does not throw', async () => {
    const buckets = activeBuckets();
    buckets.qa = 'throw';
    const { search } = routingSearch(buckets);
    const out = await runMyTickets({ search, config, today: TODAY });
    expect(out.qaBacklog).toBeNull();
    // other sections still assembled
    expect(out.tree.parents).toHaveLength(1);
    expect(renderMyTickets(out)).not.toContain('QA backlog');
  });
});

describe('runMyTickets — pending mode', () => {
  it('reports pending + warning and targets the future started-by-today sprint', async () => {
    const detectPending = issue('DEMO-1', {
      sprints: [{ id: 6, name: 'Sprint 6', state: 'future', startDate: '2026-07-10' }],
    });
    const { search } = routingSearch({ detect5: [detectPending], qa: [] });
    const out = await runMyTickets({ search, config, today: TODAY });
    expect(out.sprintMode).toBe('pending');
    expect(out.sprints.map((s) => s.name)).toEqual(['Sprint 6']);
    expect(renderMyTickets(out)).toContain('WARNING');
  });
});

describe('runMyTickets — none mode', () => {
  it('empties the tree and issues only detect + QA backlog', async () => {
    const detectNone = issue('DEMO-1', {
      sprints: [{ id: 7, name: 'Sprint 7', state: 'future', startDate: '2026-07-20' }],
    });
    const { search, jqls } = routingSearch({ detect5: [detectNone], qa: [demo100] });
    const out = await runMyTickets({ search, config, today: TODAY });

    expect(out.sprintMode).toBe('none');
    expect(out.sprints).toEqual([]);
    expect(out.tree.parents).toEqual([]);
    expect(out.tree.leaves).toEqual([]);
    expect(out.unassigned).toEqual([]);
    // only sprint-detect + QA backlog are issued
    expect(jqls).toEqual([
      'project = DEMO ORDER BY updated DESC',
      'sprint in ("QA Backlog") AND assignee = currentUser()',
    ]);
    // QA backlog section still renders
    expect(out.qaBacklog?.inProgress.map((r) => r.key)).toEqual(['DEMO-100']);
  });
});

describe('runMyTickets — sprint detect retries with max 20 when max 5 finds none', () => {
  it('issues a second detect query and then proceeds', async () => {
    const noSprintIssue = issue('DEMO-1', {}); // customfield_10007 = null
    const buckets: Buckets = { ...activeBuckets(), detect5: [noSprintIssue], detect20: [detectActive] };
    const { search, jqls } = routingSearch(buckets);
    const out = await runMyTickets({ search, config, today: TODAY });

    // two identical detect JQLs (max 5 then max 20)
    const detectCount = jqls.filter((j) => j === 'project = DEMO ORDER BY updated DESC').length;
    expect(detectCount).toBe(2);
    expect(out.sprintMode).toBe('active');
  });
});
