import { describe, it, expect } from 'vitest';
import { buildListJql } from '../src/core/jql.js';
import type { JiraConfig } from '../src/core/types.js';

// project/excludeStatuses/statusMapping/sprint 필드는 전부 config 에서 온다(계정 비종속).
const config: JiraConfig = {
  jira: {
    site: 'https://jira.example.org',
    project: 'DEMO',
    fields: { mapping: { sprint: 'customfield_10007' } },
    statusMapping: {
      in_progress: ['In Progress', '진행 중', '진행중'],
      done: ['Done', '완료'],
    },
  },
  defaults: { listLimit: 20 },
  list: { excludeStatuses: ['완료 (Done)'] },
};

describe('buildListJql — --mine ()', () => {
  const built = buildListJql({ mine: true }, config);

  // project = DEMO AND assignee = currentUser(), excludeStatuses 적용, ORDER BY updated DESC.
  it('builds the main mine JQL with excludeStatuses and ordering', () => {
    expect(built.main).toBe(
      'project = DEMO AND assignee = currentUser() AND status NOT IN ("완료 (Done)") ORDER BY updated DESC'
    );
  });

  // 하위작업 보조 JQL — assignee=currentUser() + subtask 이슈타입.
  it('builds the auxiliary subtask JQL for mine', () => {
    expect(built.subtask).toBe(
      'project = DEMO AND assignee = currentUser() AND issuetype in subTaskIssueTypes() AND status NOT IN ("완료 (Done)") ORDER BY updated DESC'
    );
  });
});

describe('buildListJql — --assignee', () => {
  // 호출부에서 accountId 로 해석해 넘긴다(여기서는 accountId 를 인용).
  const built = buildListJql({ assigneeAccountId: 'acc-1' }, config);

  it('uses the resolved accountId in the assignee condition', () => {
    expect(built.main).toBe(
      'project = DEMO AND assignee = "acc-1" AND status NOT IN ("완료 (Done)") ORDER BY updated DESC'
    );
    expect(built.subtask).toContain('assignee = "acc-1"');
    expect(built.subtask).toContain('issuetype in subTaskIssueTypes()');
  });
});

describe('buildListJql — --status', () => {
  const built = buildListJql({ status: '진행중' }, config);

  // 입력이 statusMapping 후보 상태명으로 구성된다. --status 지정 시 excludeStatuses 미적용.
  it('composes status IN the mapped candidate names and skips excludeStatuses', () => {
    expect(built.main).toBe(
      'project = DEMO AND status in ("In Progress", "진행 중", "진행중") ORDER BY updated DESC'
    );
    expect(built.main).not.toContain('NOT IN');
  });
});

describe('buildListJql — sprint / backlog', () => {
  it('current -> sprint in openSprints()', () => {
    expect(buildListJql({ sprint: 'current' }, config).main).toBe(
      'project = DEMO AND status NOT IN ("완료 (Done)") AND sprint in openSprints() ORDER BY updated DESC'
    );
  });

  it('next -> sprint in futureSprints()', () => {
    expect(buildListJql({ sprint: 'next' }, config).main).toContain('sprint in futureSprints()');
  });

  it('named sprint -> sprint = "<NAME>"', () => {
    expect(buildListJql({ sprint: 'Sprint 42' }, config).main).toContain('sprint = "Sprint 42"');
  });

  it('backlog -> sprint is EMPTY', () => {
    expect(buildListJql({ backlog: true }, config).main).toBe(
      'project = DEMO AND status NOT IN ("완료 (Done)") AND sprint is EMPTY ORDER BY updated DESC'
    );
  });
});

describe('buildListJql — type / empty / all / jql', () => {
  it('type -> issuetype = "<TYPE>"', () => {
    expect(buildListJql({ type: 'Bug' }, config).main).toContain('issuetype = "Bug"');
  });

  it('empty -> description is EMPTY', () => {
    expect(buildListJql({ empty: true }, config).main).toContain('description is EMPTY');
  });

  // --all: excludeStatuses 무시.
  it('all -> omits excludeStatuses', () => {
    const built = buildListJql({ mine: true, all: true }, config);
    expect(built.main).toBe(
      'project = DEMO AND assignee = currentUser() ORDER BY updated DESC'
    );
    expect(built.subtask).not.toContain('NOT IN');
  });

  // --jql: 전체 override, subtask 없음.
  it('jql override -> passes through, no subtask aux', () => {
    const built = buildListJql({ jql: 'project = OTHER AND labels = urgent' }, config);
    expect(built.main).toBe('project = OTHER AND labels = urgent');
    expect(built.subtask).toBeNull();
  });

  // 담당자 필터가 없으면 subtask 보조 쿼리도 없다.
  it('no assignee filter -> no subtask aux', () => {
    expect(buildListJql({ status: '진행중' }, config).subtask).toBeNull();
  });
});

it('escapes backslashes and quotes in JQL literals', () => {
  const { main } = buildListJql({ type: 'A\\B"C' }, config);
  expect(main).toContain('issuetype = "A\\\\B\\"C"');
});
