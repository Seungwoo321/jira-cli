import { describe, it, expect } from 'vitest';
import { callJiraApi } from '../src/core/client.js';
import { isJiraError } from '../src/core/errors.js';

const baseUrl = 'https://jira.example.org';
const auth = { email: 'user@example.org', token: 't' };

/** Build a fake fetch that resolves a Response-like object. */
function fakeFetch(res: {
  ok: boolean;
  status: number;
  statusText?: string;
  text: () => Promise<string>;
}) {
  return async () => res as any;
}

describe('client', () => {
  // HTTP status -> JiraError code mapping.
  const cases: Array<[number, string, string]> = [
    [401, 'Unauthorized', 'AUTH_INVALID'],
    [403, 'Forbidden', 'PERMISSION_DENIED'],
    [404, 'Not Found', 'TICKET_NOT_FOUND'],
    [500, 'Server Error', 'UNKNOWN_ERROR'],
  ];

  for (const [status, statusText, code] of cases) {
    it(`maps HTTP ${status} to ${code}`, async () => {
      const fetchImpl = fakeFetch({
        ok: false,
        status,
        statusText,
        text: async () => 'nope',
      });
      try {
        await callJiraApi(baseUrl, 'GET', '/rest/api/3/myself', auth, undefined, fetchImpl);
        expect.unreachable(`callJiraApi should have thrown for ${status}`);
      } catch (err) {
        expect(isJiraError(err)).toBe(true);
        expect((err as any).error.code).toBe(code);
      }
    });
  }

  // fetch throwing (network failure) -> NETWORK_ERROR.
  it('maps a thrown fetch to NETWORK_ERROR', async () => {
    const fetchImpl = async () => {
      throw new Error('conn refused');
    };
    try {
      await callJiraApi(baseUrl, 'GET', '/rest/api/3/myself', auth, undefined, fetchImpl);
      expect.unreachable('callJiraApi should have thrown');
    } catch (err) {
      expect(isJiraError(err)).toBe(true);
      expect((err as any).error.code).toBe('NETWORK_ERROR');
    }
  });

  // happy path: ok response with a JSON body parses to the object.
  it('resolves parsed JSON on ok response', async () => {
    const fetchImpl = fakeFetch({
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => JSON.stringify({ accountId: 'x' }),
    });
    const result = await callJiraApi<{ accountId: string }>(
      baseUrl,
      'GET',
      '/rest/api/3/myself',
      auth,
      undefined,
      fetchImpl,
    );
    expect(result).toEqual({ accountId: 'x' });
  });

  // empty body: 204/empty text resolves to {}.
  it('resolves {} on ok response with empty body', async () => {
    const fetchImpl = fakeFetch({
      ok: true,
      status: 204,
      statusText: 'No Content',
      text: async () => '',
    });
    const result = await callJiraApi(baseUrl, 'DELETE', '/rest/api/3/issue/X-1', auth, undefined, fetchImpl);
    expect(result).toEqual({});
  });
});
