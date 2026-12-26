import { describe, it, expect } from 'vitest';
import { getAuth, basicAuthHeader } from '../src/core/auth.js';
import { isJiraError } from '../src/core/errors.js';

describe('auth', () => {
  // ENV creds win over config.auth even when they differ.
  it('getAuth returns ENV creds when both env vars are set (env wins over config)', () => {
    const env = { JIRA_EMAIL: 'env@example.org', JIRA_API_TOKEN: 'envtok' };
    const config = {
      jira: { site: 's', project: 'p', statusMapping: {} },
      auth: { email: 'cfg@example.org', apiToken: 'cfgtok' },
    };
    const result = getAuth(config as any, env);
    expect(result).toEqual({ email: 'env@example.org', token: 'envtok' });
  });

  // basicAuthHeader encodes 'email:token' as base64 with a 'Basic ' prefix.
  it('basicAuthHeader base64-encodes email:token', () => {
    const header = basicAuthHeader({ email: 'user@example.org', token: 'tok' });
    expect(header).toBe('Basic ' + Buffer.from('user@example.org:tok').toString('base64'));
  });

  // no env vars and no config.auth throws AUTH_MISSING.
  it('getAuth throws AUTH_MISSING when neither env nor config provides creds', () => {
    const env = {};
    const config = { jira: { site: 's', project: 'p', statusMapping: {} } };
    try {
      getAuth(config as any, env);
      expect.unreachable('getAuth should have thrown');
    } catch (err) {
      expect(isJiraError(err)).toBe(true);
      expect((err as any).error.code).toBe('AUTH_MISSING');
    }
  });

  // config-provided path: empty env falls back to config.auth (apiToken -> token).
  it('getAuth returns config creds when env is empty but config.auth is present', () => {
    const env = {};
    const config = {
      jira: { site: 's', project: 'p', statusMapping: {} },
      auth: { email: 'cfg@example.org', apiToken: 'cfgtok' },
    };
    const result = getAuth(config as any, env);
    expect(result).toEqual({ email: 'cfg@example.org', token: 'cfgtok' });
  });
});
