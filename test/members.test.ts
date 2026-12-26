import { describe, it, expect } from 'vitest';
import { findTeamMember, getTeamMemberName } from '../src/core/members.js';
import type { JiraConfig } from '../src/core/types.js';

const config: JiraConfig = {
  jira: { site: 'https://jira.example.org', project: 'DEMO', statusMapping: {} },
  team: {
    members: [
      { name: '예제하나', aliases: ['sampleone', '하나'], jira: '예제하나', accountId: 'acc-1' },
      { name: '예제둘', aliases: ['sampletwo'], jira: 'Demo Two', accountId: 'acc-2' },
    ],
  },
};

describe('members', () => {
  it('findTeamMember matches by exact name', () => {
    expect(findTeamMember(config, '예제하나')?.accountId).toBe('acc-1');
  });

  it('findTeamMember matches by alias (case-insensitive)', () => {
    expect(findTeamMember(config, 'SAMPLEONE')?.accountId).toBe('acc-1');
  });

  it('findTeamMember matches by jira display name', () => {
    expect(findTeamMember(config, 'Demo Two')?.accountId).toBe('acc-2');
  });

  it('findTeamMember returns null when unknown', () => {
    expect(findTeamMember(config, 'nobody')).toBeNull();
  });

  // name resolved via team.members.
  it('getTeamMemberName resolves accountId to the configured name', () => {
    expect(getTeamMemberName('acc-2', config)).toBe('예제둘');
  });

  // fallback to displayName when accountId is not in team.members.
  it('getTeamMemberName falls back to the provided displayName', () => {
    expect(getTeamMemberName('acc-999', config, 'External User')).toBe('External User');
  });

  it('getTeamMemberName falls back to accountId when no fallback given', () => {
    expect(getTeamMemberName('acc-999', config)).toBe('acc-999');
  });
});
