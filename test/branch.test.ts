import { describe, it, expect } from 'vitest';
import {
  parseBranch,
  extractTicketKey,
  resolveTicketFromBranch,
  getCurrentBranch,
} from '../src/core/branch.js';
import { isJiraError } from '../src/core/errors.js';
import type { JiraConfig } from '../src/core/types.js';

/** Account-agnostic fixture config: patterns come from config, nothing hardcoded in src. */
const config: JiraConfig = {
  jira: { site: 'https://jira.example.org', project: 'DEMO', statusMapping: {} },
  branch: {
    patterns: [
      '^(?<type>feature|bugfix|hotfix|chore)/(?<ticket>DEMO-\\d+)/(?<desc>.*)$',
      '^(?<type>feature|bugfix|hotfix|chore)/(?<ticket>DEMO-\\d+)$',
      '^(?<ticket>DEMO-\\d+)/(?<desc>.*)$',
      '^(?<ticket>DEMO-\\d+)$',
    ],
    ticketRegex: 'DEMO-\\d+',
    recommended: 'feature/DEMO-1234/short-description',
  },
};

describe('branch', () => {
  // extract ticket from feature/DEMO-101/desc.
  it('parseBranch extracts ticket + type + desc from a full branch name', () => {
    const parsed = parseBranch('feature/DEMO-101/add-login', config);
    expect(parsed.ticket).toBe('DEMO-101');
    expect(parsed.type).toBe('feature');
    expect(parsed.description).toBe('add-login');
  });

  it('extractTicketKey returns the ticket key', () => {
    expect(extractTicketKey('feature/DEMO-101/add-login', config)).toBe('DEMO-101');
    expect(extractTicketKey('DEMO-42', config)).toBe('DEMO-42');
  });

  it('falls back to ticketRegex when no named pattern matches', () => {
    const parsed = parseBranch('weird-DEMO-777-branch', config);
    expect(parsed.ticket).toBe('DEMO-777');
    expect(parsed.type).toBeNull();
  });

  // no ticket key -> BRANCH_NO_TICKET with recommended format.
  it('extractTicketKey throws BRANCH_NO_TICKET with recommended format when absent', () => {
    try {
      extractTicketKey('sprint/20260220', config);
      expect.unreachable('extractTicketKey should have thrown');
    } catch (err) {
      expect(isJiraError(err)).toBe(true);
      expect((err as any).error.code).toBe('BRANCH_NO_TICKET');
      expect((err as any).error.details).toContain('feature/DEMO-1234/short-description');
    }
  });

  // git call is injectable — end-to-end without touching the real repo.
  it('resolveTicketFromBranch reads the injected branch name', () => {
    const key = resolveTicketFromBranch(config, () => 'feature/DEMO-101/desc');
    expect(key).toBe('DEMO-101');
  });

  it('resolveTicketFromBranch surfaces BRANCH_NO_TICKET for a ticketless branch', () => {
    try {
      resolveTicketFromBranch(config, () => 'sprint/20260220');
      expect.unreachable('resolveTicketFromBranch should have thrown');
    } catch (err) {
      expect(isJiraError(err)).toBe(true);
      expect((err as any).error.code).toBe('BRANCH_NO_TICKET');
    }
  });

  it('getCurrentBranch delegates to the injected reader', () => {
    expect(getCurrentBranch(() => 'main')).toBe('main');
  });
});
