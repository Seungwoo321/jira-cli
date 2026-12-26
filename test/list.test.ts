import { describe, it, expect } from 'vitest';
import { runList, buildListRow, buildListFields } from '../src/commands/list.js';
import { renderList } from '../src/render/list.js';
import type { JiraConfig, JiraIssue } from '../src/core/types.js';

const config: JiraConfig = {
  jira: {
    site: 'https://jira.example.org',
    project: 'DEMO',
    fields: {
      list: ['summary', 'status', 'assignee', 'issuetype', 'updated'],
      mapping: { sprint: 'customfield_10007' },
    },
    statusMapping: { in_progress: ['In Progress', '진행중'], done: ['Done', '완료'] },
  },
  team: {
    members: [{ name: '예제하나', aliases: ['sampleone'], jira: '예제하나', accountId: 'acc-1' }],
  },
  defaults: { listLimit: 20 },
  list: { excludeStatuses: ['완료 (Done)'] },
};

const auth = { email: 'user@example.org', token: 't' };

function status(name: string, categoryName = 'In Progress', categoryKey = 'indeterminate') {
  return { id: '3', name, statusCategory: { id: 4, key: categoryKey, name: categoryName } };
}

function issue(
  key: string,
  summary: string,
  typeName: string,
  opts: {
    assigneeId?: string;
    parent?: { key: string; summary: string };
    sprints?: Array<{ id: number; name: string; state: string }>;
    statusName?: string;
    statusCategory?: string;
  } = {}
): JiraIssue {
  return {
    id: key.replace(/\D/g, ''),
    key,
    self: `https://jira.example.org/rest/api/3/issue/${key}`,
    fields: {
      summary,
      status: status(opts.statusName ?? 'In Progress', opts.statusCategory ?? 'In Progress'),
      assignee: opts.assigneeId
        ? { accountId: opts.assigneeId, displayName: 'Raw Jira Name' }
        : null,
      reporter: null,
      issuetype: { id: '1', name: typeName, subtask: typeName === 'Subtask' },
      created: '2026-07-01T10:00:00.000+0900',
      updated: '2026-07-10T12:00:00.000+0900',
      ...(opts.parent
        ? { parent: { key: opts.parent.key, fields: { summary: opts.parent.summary } } }
        : {}),
      customfield_10007: opts.sprints ?? null,
    },
  };
}

// DEMO-1: 부모 스토리(활성 스프린트), DEMO-2: 내 하위작업(스프린트 없음, main+aux 양쪽 등장),
// DEMO-3: 내 하위작업(aux 에만 등장).
const demo1 = issue('DEMO-1', 'Parent story', 'Story', {
  assigneeId: 'acc-1',
  sprints: [{ id: 5, name: 'Sprint 5', state: 'active' }],
});
const demo2 = issue('DEMO-2', 'My subtask A', 'Subtask', {
  assigneeId: 'acc-1',
  parent: { key: 'DEMO-1', summary: 'Parent story' },
});
const demo3 = issue('DEMO-3', 'My subtask B', 'Subtask', {
  assigneeId: 'acc-1',
  parent: { key: 'DEMO-1', summary: 'Parent story' },
});

/** JQL 로 응답을 라우팅하는 가짜 fetch. subtask 보조쿼리는 subTaskIssueTypes() 포함. */
function routingFetch(mainIssues: JiraIssue[], subtaskIssues: JiraIssue[]) {
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    const jql = new URL(url).searchParams.get('jql') ?? '';
    const issues = jql.includes('subTaskIssueTypes()') ? subtaskIssues : mainIssues;
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => JSON.stringify({ issues, total: issues.length }),
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe('buildListFields', () => {
  it('unions config.fields.list with duedate/priority/subtasks/parent and the sprint field', () => {
    expect(buildListFields(config)).toEqual([
      'summary',
      'status',
      'assignee',
      'issuetype',
      'updated',
      'duedate',
      'priority',
      'subtasks',
      'parent',
      'customfield_10007',
    ]);
  });
});

describe('buildListRow', () => {
  const row = buildListRow(demo1, config, 'customfield_10007');

  // 정규화 행 — 원본 Jira 봉투(self/id/fields)를 흘리지 않는다.
  it('normalizes to a row without raw Jira envelope fields', () => {
    expect(row).not.toHaveProperty('self');
    expect(row).not.toHaveProperty('id');
    expect(row).not.toHaveProperty('fields');
  });

  it('resolves assignee via team.members and extracts the active sprint name', () => {
    expect(row.assignee).toBe('예제하나'); // raw displayName 이 아니라 team.members 이름
    expect(row.sprint).toBe('Sprint 5');
    expect(row.statusCategory).toBe('In Progress');
  });

  it('reports null sprint (backlog) when the sprint field is empty', () => {
    expect(buildListRow(demo2, config, 'customfield_10007').sprint).toBeNull();
  });
});

describe('runList — --mine subtask merge/dedup', () => {
  it('caps the merged rows and skips unnecessary searches once the limit is reached', async () => {
    const { fetchImpl, calls } = routingFetch([demo1], [demo2, demo3]);
    const merged = await runList({ mine: true, limit: 2 }, config, auth, fetchImpl);
    expect(merged.issues.map((row) => row.key)).toEqual(['DEMO-1', 'DEMO-2']);
    expect(merged.total).toBe(2);
    const full = await runList({ mine: true, limit: 1 }, config, auth, fetchImpl);
    expect(full.query.subtaskJql).toBeNull();
    expect(calls).toHaveLength(3);
  });

  it('merges the subtask aux results and dedups by key', async () => {
    // main 쿼리: DEMO-1, DEMO-2 / subtask 보조쿼리: DEMO-2(중복), DEMO-3
    const { fetchImpl, calls } = routingFetch([demo1, demo2], [demo2, demo3]);
    const out = await runList({ mine: true }, config, auth, fetchImpl);

    expect(calls.length).toBe(2); // main + subtask
    expect(out.total).toBe(3);
    expect(out.issues.map((i) => i.key)).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-3']); // DEMO-2 dedup
  });

  // --json 구조 { total, issues[], query }, query.jql 은 실제 실행된 JQL.
  it('produces the {total, issues, query} shape with the executed JQL', async () => {
    const { fetchImpl } = routingFetch([demo1, demo2], [demo2, demo3]);
    const out = await runList({ mine: true }, config, auth, fetchImpl);

    expect(Object.keys(out).sort()).toEqual(['issues', 'query', 'total']);
    expect(out.query.jql).toBe(
      'project = DEMO AND assignee = currentUser() AND status NOT IN ("완료 (Done)") ORDER BY updated DESC'
    );
    expect(out.query.subtaskJql).toContain('issuetype in subTaskIssueTypes()');
    expect(out.query.mine).toBe(true);
    expect(out.query.limit).toBe(20);
  });
});

describe('runList — --assignee resolution', () => {
  it('resolves the assignee name to accountId via team.members in the JQL', async () => {
    const { fetchImpl } = routingFetch([demo1], []);
    const out = await runList({ assignee: 'sampleone' }, config, auth, fetchImpl);
    expect(out.query.jql).toContain('assignee = "acc-1"');
  });
});

describe('renderList vs json', () => {
  it('default render groups by sprint and status as a human tree (not JSON)', async () => {
    const { fetchImpl } = routingFetch([demo1, demo2], [demo3]);
    const out = await runList({ mine: true }, config, auth, fetchImpl);
    const text = renderList(out);

    expect(text).toContain('## Sprint 5 (1)'); // 스프린트 그룹 헤더
    expect(text).toContain('## Backlog (2)'); // 스프린트 없는 하위작업
    expect(text).toContain('[In Progress]'); // 상태 카테고리 그룹
    expect(text).toContain('DEMO-1');
    expect(text).toContain('@예제하나'); // 해석된 담당자 이름
    expect(() => JSON.parse(text)).toThrow(); // 사람용 트리이지 JSON 이 아님
  });

  it('renders an empty result gracefully', () => {
    const text = renderList({
      total: 0,
      issues: [],
      query: {
        jql: 'project = DEMO ORDER BY updated DESC',
        subtaskJql: null,
        mine: false,
        assignee: null,
        status: null,
        type: null,
        sprint: null,
        backlog: false,
        empty: false,
        all: false,
        limit: 20,
      },
    });
    expect(text).toContain('Issues (0)');
    expect(text).toContain('(none)');
  });
});
