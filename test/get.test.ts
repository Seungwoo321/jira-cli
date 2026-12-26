import { describe, it, expect } from 'vitest';
import { buildIssueOutput } from '../src/commands/get.js';
import { renderIssueCompact } from '../src/render/issue.js';
import { getIssue } from '../src/core/api/issues.js';
import { isJiraError } from '../src/core/errors.js';
import type { JiraConfig, JiraIssue } from '../src/core/types.js';

const config: JiraConfig = {
  jira: { site: 'https://jira.example.org', project: 'DEMO', statusMapping: {} },
  team: {
    members: [{ name: '예제하나', aliases: ['sampleone'], jira: '예제하나', accountId: 'acc-1' }],
  },
  defaults: { includeComments: 2 },
};

function adfDoc(text: string) {
  return {
    type: 'doc',
    version: 1,
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  };
}

/** Verbose raw Jira response — the CLI must normalize, not dump this. */
const fixture: JiraIssue = {
  id: '10001',
  key: 'DEMO-101',
  self: 'https://jira.example.org/rest/api/3/issue/10001',
  fields: {
    summary: 'Implement login',
    description: adfDoc('This is the description body.'),
    status: {
      id: '3',
      name: 'In Progress',
      statusCategory: { id: 4, key: 'indeterminate', name: 'In Progress' },
    },
    assignee: {
      accountId: 'acc-1',
      displayName: 'Seungwoo (raw jira name)',
    },
    reporter: {
      accountId: 'acc-999',
      displayName: 'External Reporter',
    },
    issuetype: { id: '10', name: 'Story', subtask: false },
    priority: { id: '2', name: 'High' },
    duedate: '2026-07-20',
    parent: { key: 'DEMO-100', fields: { summary: 'Epic: Auth' } },
    subtasks: [
      {
        key: 'DEMO-102',
        fields: {
          summary: 'Login form',
          status: {
            id: '1',
            name: 'To Do',
            statusCategory: { id: 2, key: 'new', name: 'To Do' },
          },
        },
      },
    ],
    labels: ['auth', 'frontend'],
    created: '2026-07-01T10:00:00.000+0900',
    updated: '2026-07-10T12:00:00.000+0900',
    comment: {
      total: 3,
      comments: [
        {
          id: 'c1',
          author: { accountId: 'acc-1', displayName: '예제하나' },
          body: adfDoc('first comment'),
          created: '2026-07-02T00:00:00.000+0900',
          updated: '2026-07-02T00:00:00.000+0900',
        },
        {
          id: 'c2',
          author: { accountId: 'acc-1', displayName: '예제하나' },
          body: adfDoc('second comment'),
          created: '2026-07-03T00:00:00.000+0900',
          updated: '2026-07-03T00:00:00.000+0900',
        },
        {
          id: 'c3',
          author: { accountId: 'acc-1', displayName: '예제하나' },
          body: adfDoc('third comment'),
          created: '2026-07-04T00:00:00.000+0900',
          updated: '2026-07-04T00:00:00.000+0900',
        },
      ],
    },
  },
};

describe('buildIssueOutput', () => {
  const out = buildIssueOutput(fixture, config);

  // normalized shape.
  it('maps key, summary, status, statusCategory, issuetype, priority, duedate, labels', () => {
    expect(out.key).toBe('DEMO-101');
    expect(out.summary).toBe('Implement login');
    expect(out.status).toBe('In Progress');
    expect(out.statusCategory).toBe('In Progress');
    expect(out.issuetype).toBe('Story');
    expect(out.priority).toBe('High');
    expect(out.duedate).toBe('2026-07-20');
    expect(out.labels).toEqual(['auth', 'frontend']);
  });

  // description ADF -> plain text.
  it('converts ADF description to plain text', () => {
    expect(out.description).toBe('This is the description body.');
  });

  // assignee name resolved via team.members; reporter falls back to displayName.
  it('resolves assignee name via team.members and reporter via displayName fallback', () => {
    expect(out.assignee).toEqual({ name: '예제하나', accountId: 'acc-1' });
    expect(out.reporter).toEqual({ name: 'External Reporter', accountId: 'acc-999' });
  });

  // parent + subtasks.
  it('maps parent{key,summary} and subtasks[{key,summary,status}]', () => {
    expect(out.parent).toEqual({ key: 'DEMO-100', summary: 'Epic: Auth' });
    expect(out.subtasks).toEqual([{ key: 'DEMO-102', summary: 'Login form', status: 'To Do' }]);
  });

  it('omits all comments when includeComments is zero', () => {
    expect(buildIssueOutput(fixture, { ...config, defaults: { includeComments: 0 } }).comments).toEqual([]);
  });

  // comments limited to recent N (includeComments=2) with ADF bodies as plain text.
  it('keeps only the recent N comments (config.defaults.includeComments)', () => {
    expect(out.comments.map((c) => c.id)).toEqual(['c2', 'c3']);
    expect(out.comments[0].body).toBe('second comment');
    expect(out.comments[1].author).toBe('예제하나');
  });

  // url = {site}/browse/{KEY}.
  it('builds url from config.jira.site + key', () => {
    expect(out.url).toBe('https://jira.example.org/browse/DEMO-101');
  });

  // output does not carry raw Jira envelope fields.
  it('does not leak raw Jira response fields (self/id/fields)', () => {
    expect(out).not.toHaveProperty('self');
    expect(out).not.toHaveProperty('id');
    expect(out).not.toHaveProperty('fields');
  });
});

describe('renderIssueCompact', () => {
  const out = buildIssueOutput(fixture, config);
  const text = renderIssueCompact(out);

  // compact renders the SAME data in a human-readable form.
  it('renders the same normalized data as human-readable text', () => {
    expect(text).toContain('DEMO-101');
    expect(text).toContain('In Progress');
    expect(text).toContain('Implement login');
    expect(text).toContain('This is the description body.');
    expect(text).toContain('예제하나'); // resolved assignee name
    expect(text).toContain('DEMO-102'); // subtask
    expect(text).toContain('second comment'); // recent-N comment body
    expect(text).toContain('https://jira.example.org/browse/DEMO-101');
  });

  it('is not JSON', () => {
    expect(() => JSON.parse(text)).toThrow();
  });
});

describe('getIssue error path', () => {
  function fakeFetch(res: { ok: boolean; status: number; statusText?: string; text: () => Promise<string> }) {
    return async () => res as any;
  }

  // nonexistent key -> 404 -> TICKET_NOT_FOUND.
  it('surfaces TICKET_NOT_FOUND on 404', async () => {
    const fetchImpl = fakeFetch({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      text: async () => 'Issue does not exist',
    });
    try {
      await getIssue('https://jira.example.org', 'DEMO-999999', { email: 'user@example.org', token: 't' }, ['summary'], fetchImpl);
      expect.unreachable('getIssue should have thrown');
    } catch (err) {
      expect(isJiraError(err)).toBe(true);
      expect((err as any).error.code).toBe('TICKET_NOT_FOUND');
    }
  });

  // happy path: getIssue returns the parsed issue and requests the fields param.
  it('requests fields and returns the parsed issue', async () => {
    let calledUrl = '';
    const fetchImpl = (async (url: string) => {
      calledUrl = url;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => JSON.stringify(fixture),
      } as any;
    }) as unknown as typeof fetch;

    const issue = await getIssue(
      'https://jira.example.org',
      'DEMO-101',
      { email: 'user@example.org', token: 't' },
      ['summary', 'status'],
      fetchImpl
    );
    expect(issue.key).toBe('DEMO-101');
    expect(calledUrl).toContain('/rest/api/3/issue/DEMO-101?');
    expect(calledUrl).toContain('fields=summary%2Cstatus');
  });
});
