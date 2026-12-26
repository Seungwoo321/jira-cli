/**
 * 사용자 관련 Jira API.
 */

import type { JiraAuth } from '../auth.js';
import { callJiraApi } from '../client.js';

/**
 * 인증된 현재 사용자 정보를 반환한다(GET /rest/api/3/myself).
 * accountId 를 currentUser() JQL 우회 없이 1콜로 확보한다.
 */
export async function getMyself(
  baseUrl: string,
  auth: JiraAuth,
  fetchImpl?: typeof fetch
): Promise<{ accountId: string; displayName: string; emailAddress?: string }> {
  const me = await callJiraApi<{
    accountId: string;
    displayName: string;
    emailAddress?: string;
  }>(baseUrl, 'GET', '/rest/api/3/myself', auth, undefined, fetchImpl);

  return {
    accountId: me.accountId,
    displayName: me.displayName,
    emailAddress: me.emailAddress,
  };
}
