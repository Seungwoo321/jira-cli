import { describe, it, expect } from 'vitest';
import {
  getSprintFieldId,
  getQaBacklogSprintName,
  extractSprintsFromIssue,
  collectSprints,
  computeSprintMode,
  selectTargetSprints,
  DEFAULT_QA_BACKLOG_SPRINT_NAME,
  type SprintObject,
} from '../src/core/sprint.js';
import type { JiraConfig, JiraIssue } from '../src/core/types.js';

function baseConfig(overrides: Partial<JiraConfig['jira']> = {}): JiraConfig {
  return {
    jira: {
      site: 'https://jira.example.org',
      project: 'DEMO',
      fields: { mapping: { sprint: 'customfield_10007' } },
      statusMapping: {},
      ...overrides,
    },
  };
}

function issueWithSprints(
  key: string,
  sprints: SprintObject[] | null,
  fieldId = 'customfield_10007'
): JiraIssue {
  return {
    id: key.replace(/\D/g, ''),
    key,
    self: '',
    fields: {
      summary: key,
      status: { id: '1', name: 'To Do', statusCategory: { id: 2, key: 'new', name: 'To Do' } },
      assignee: null,
      reporter: null,
      issuetype: { id: '1', name: 'Story', subtask: false },
      created: '',
      updated: '',
      [fieldId]: sprints,
    } as unknown as JiraIssue['fields'],
  };
}

const TODAY = new Date('2026-07-13T00:00:00.000Z');

describe('getSprintFieldId — account-agnostic', () => {
  it('reads the field id from config.jira.fields.mapping.sprint', () => {
    expect(getSprintFieldId(baseConfig())).toBe('customfield_10007');
  });

  it('returns undefined (no hardcoded site-specific id) when the mapping is absent', () => {
    const config = baseConfig({ fields: {} });
    expect(getSprintFieldId(config)).toBeUndefined();
  });
});

describe('getQaBacklogSprintName', () => {
  it('defaults to "QA Backlog" when unset', () => {
    expect(getQaBacklogSprintName(baseConfig())).toBe(DEFAULT_QA_BACKLOG_SPRINT_NAME);
    expect(getQaBacklogSprintName(baseConfig())).toBe('QA Backlog');
  });

  it('reads the configured override', () => {
    expect(getQaBacklogSprintName(baseConfig({ qaBacklogSprintName: 'QA 대기' }))).toBe('QA 대기');
  });
});

describe('extractSprintsFromIssue', () => {
  it('extracts name/state/startDate/endDate from the mapped field', () => {
    const issue = issueWithSprints('DEMO-1', [
      { id: 5, name: 'Sprint 5', state: 'active', startDate: '2026-07-01', endDate: '2026-07-14' },
    ]);
    expect(extractSprintsFromIssue(issue, 'customfield_10007')).toEqual([
      { id: 5, name: 'Sprint 5', state: 'active', startDate: '2026-07-01', endDate: '2026-07-14' },
    ]);
  });

  it('returns [] when the field id is undefined (no hardcoded fallback)', () => {
    const issue = issueWithSprints('DEMO-1', [{ id: 5, name: 'Sprint 5', state: 'active' }]);
    expect(extractSprintsFromIssue(issue, undefined)).toEqual([]);
  });

  it('returns [] when the field value is null/empty', () => {
    expect(extractSprintsFromIssue(issueWithSprints('DEMO-1', null), 'customfield_10007')).toEqual([]);
  });
});

describe('collectSprints — dedupe by name, prefer the entry that carries state', () => {
  it('merges sprints across issues and keeps the stateful entry', () => {
    const a = issueWithSprints('DEMO-1', [{ id: 5, name: 'Sprint 5' }]); // no state
    const b = issueWithSprints('DEMO-2', [{ id: 5, name: 'Sprint 5', state: 'active' }]);
    const c = issueWithSprints('DEMO-3', [{ id: 6, name: 'Sprint 6', state: 'future' }]);
    const collected = collectSprints([a, b, c], 'customfield_10007');
    expect(collected).toHaveLength(2);
    expect(collected.find((s) => s.name === 'Sprint 5')?.state).toBe('active');
    expect(collected.find((s) => s.name === 'Sprint 6')?.state).toBe('future');
  });
});

describe('computeSprintMode', () => {
  it('is active when any sprint state is active', () => {
    const sprints: SprintObject[] = [
      { name: 'Sprint 5', state: 'active', startDate: '2026-07-01' },
      { name: 'Sprint 6', state: 'future', startDate: '2026-07-20' },
    ];
    expect(computeSprintMode(sprints, TODAY)).toBe('active');
  });

  it('is pending when no active but a future sprint has startDate <= today', () => {
    const sprints: SprintObject[] = [
      { name: 'Sprint 6', state: 'future', startDate: '2026-07-10' }, // started-by-today
    ];
    expect(computeSprintMode(sprints, TODAY)).toBe('pending');
  });

  it('is none when only future sprints with startDate in the future exist', () => {
    const sprints: SprintObject[] = [
      { name: 'Sprint 7', state: 'future', startDate: '2026-07-20' },
    ];
    expect(computeSprintMode(sprints, TODAY)).toBe('none');
  });

  it('is none when only closed sprints exist', () => {
    const sprints: SprintObject[] = [
      { name: 'Sprint 4', state: 'closed', startDate: '2026-06-01', endDate: '2026-06-14' },
    ];
    expect(computeSprintMode(sprints, TODAY)).toBe('none');
  });

  it('is none for an empty sprint list', () => {
    expect(computeSprintMode([], TODAY)).toBe('none');
  });
});

describe('selectTargetSprints', () => {
  const sprints: SprintObject[] = [
    { name: 'Sprint 5', state: 'active', startDate: '2026-07-01' },
    { name: 'Sprint 6', state: 'future', startDate: '2026-07-10' }, // pending-eligible
    { name: 'Sprint 7', state: 'future', startDate: '2026-07-20' }, // future, not yet
    { name: 'Sprint 4', state: 'closed' },
  ];

  it('active mode → only active sprints', () => {
    expect(selectTargetSprints(sprints, 'active', TODAY).map((s) => s.name)).toEqual(['Sprint 5']);
  });

  it('pending mode → only future sprints with startDate <= today', () => {
    expect(selectTargetSprints(sprints, 'pending', TODAY).map((s) => s.name)).toEqual(['Sprint 6']);
  });

  it('none mode → empty (tree section is cleared)', () => {
    expect(selectTargetSprints(sprints, 'none', TODAY)).toEqual([]);
  });
});
