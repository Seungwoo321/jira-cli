import { describe, it, expect } from 'vitest';
import { assembleStoryTree, isDone, toMyRow } from '../src/core/story-tree.js';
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

/** categoryKey: 'new'(To Do) | 'indeterminate'(In Progress) | 'done'. */
function issue(
  key: string,
  opts: {
    summary?: string;
    type?: string;
    categoryKey?: 'new' | 'indeterminate' | 'done';
    statusName?: string;
    assigneeId?: string;
    parent?: { key: string; summary: string };
  } = {}
): JiraIssue {
  const categoryKey = opts.categoryKey ?? 'indeterminate';
  const categoryName =
    categoryKey === 'done' ? 'Done' : categoryKey === 'new' ? 'To Do' : 'In Progress';
  return {
    id: key.replace(/\D/g, ''),
    key,
    self: '',
    fields: {
      summary: opts.summary ?? key,
      status: {
        id: '1',
        name: opts.statusName ?? categoryName,
        statusCategory: { id: 1, key: categoryKey, name: categoryName },
      },
      assignee: opts.assigneeId
        ? { accountId: opts.assigneeId, displayName: 'Raw Jira Name' }
        : null,
      reporter: null,
      issuetype: { id: '1', name: opts.type ?? 'Story', subtask: opts.type === 'Subtask' },
      created: '',
      updated: '',
      ...(opts.parent
        ? { parent: { key: opts.parent.key, fields: { summary: opts.parent.summary } } }
        : {}),
    },
  };
}

describe('isDone — client-side by statusCategory.key', () => {
  it('is true only for the "done" category key (not by status name)', () => {
    expect(isDone(issue('DEMO-1', { categoryKey: 'done', statusName: '배포됨' }))).toBe(true);
    expect(isDone(issue('DEMO-2', { categoryKey: 'indeterminate', statusName: 'Done-ish' }))).toBe(
      false
    );
  });
});

describe('toMyRow', () => {
  it('resolves assignee via team.members and carries the statusCategory key', () => {
    const row = toMyRow(issue('DEMO-1', { assigneeId: 'acc-1', categoryKey: 'indeterminate' }), config);
    expect(row.assignee).toBe('예제하나'); // not the raw displayName
    expect(row.statusCategoryKey).toBe('indeterminate');
    expect(row).not.toHaveProperty('fields'); // no raw Jira envelope
  });
});

describe('assembleStoryTree', () => {
  // DEMO-1: my story (parent). DEMO-9: my independent story (leaf, no subtasks).
  const demo1 = issue('DEMO-1', { summary: 'Parent story', type: 'Story', assigneeId: 'acc-1' });
  const demo9 = issue('DEMO-9', { summary: 'Independent task', type: 'Task', assigneeId: 'acc-1' });
  // subtasks under DEMO-1: DEMO-2 (in progress), DEMO-3 (done).
  const demo2 = issue('DEMO-2', {
    summary: 'Subtask A',
    type: 'Subtask',
    assigneeId: 'acc-1',
    categoryKey: 'indeterminate',
    parent: { key: 'DEMO-1', summary: 'Parent story' },
  });
  const demo3 = issue('DEMO-3', {
    summary: 'Subtask B (done)',
    type: 'Subtask',
    assigneeId: 'acc-1',
    categoryKey: 'done',
    parent: { key: 'DEMO-1', summary: 'Parent story' },
  });
  const sprintIssues = [demo1, demo9];

  const tree = assembleStoryTree([demo1, demo9], [demo2, demo3], sprintIssues, config);

  it('does not repeat a child as an independent issue', () => {
    const result = assembleStoryTree([demo1, demo2], [demo2], sprintIssues, config);
    expect(result.leaves).toEqual([]);
    expect(result.parents[0].children).toHaveLength(1);
  });

  it('places my subtasks under their parent via the parent field (reverse lookup)', () => {
    expect(tree.parents).toHaveLength(1);
    expect(tree.parents[0].key).toBe('DEMO-1');
    expect(tree.parents[0].children.map((c) => c.key)).toEqual(['DEMO-2']);
  });

  it('rolls up done_cnt/total counting done, but excludes done from displayed children', () => {
    const parent = tree.parents[0];
    expect(parent.total).toBe(2); // DEMO-2 + DEMO-3 (done counted)
    expect(parent.done_cnt).toBe(1); // DEMO-3
    expect(parent.children.map((c) => c.key)).toEqual(['DEMO-2']); // DEMO-3 (done) excluded from display
    expect(parent.summary).toBe('Parent story');
  });

  it('separates MY_LEAVES: my stories/tasks with no subtasks in the map', () => {
    expect(tree.leaves.map((l) => l.key)).toEqual(['DEMO-9']);
    // DEMO-1 is a parent, so it must NOT also appear as a leaf.
    expect(tree.leaves.map((l) => l.key)).not.toContain('DEMO-1');
  });

  it('falls back to the subtask.parent summary when parent meta is absent', () => {
    // No parent-meta and DEMO-1 not in myItems: only the subtask carries the parent summary.
    const t = assembleStoryTree([], [demo2, demo3], [], config);
    expect(t.parents).toHaveLength(1);
    expect(t.parents[0].summary).toBe('Parent story');
    expect(t.parents[0].total).toBe(2);
  });
});
