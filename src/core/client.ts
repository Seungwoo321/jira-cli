/**
 * Jira REST API 공통 HTTP 래퍼.
 *
 * fetch 는 주입 가능(fetchImpl) — 기본은 전역 fetch(Node 20+ 내장).
 * HTTP 에러는 상태코드별 ErrorCode 로, 네트워크 예외는 NETWORK_ERROR 로 변환한다.
 */

import type { JiraAuth } from './auth.js';
import { basicAuthHeader } from './auth.js';
import { createError, isJiraError } from './errors.js';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export async function callJiraApi<T>(
  baseUrl: string,
  method: HttpMethod,
  endpoint: string,
  auth: JiraAuth,
  body?: unknown,
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  const url = `${baseUrl}${endpoint}`;

  try {
    const response = await fetchImpl(url, {
      method,
      redirect: 'error',
      headers: {
        Authorization: basicAuthHeader(auth),
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (!response.ok) {
      const errorText = await response.text();

      if (response.status === 401) {
        throw createError('AUTH_INVALID', 'Invalid credentials', errorText);
      }
      if (response.status === 403) {
        throw createError('PERMISSION_DENIED', 'Permission denied', errorText);
      }
      if (response.status === 404) {
        throw createError('TICKET_NOT_FOUND', 'Issue not found', errorText);
      }

      throw createError(
        'UNKNOWN_ERROR',
        `Jira API error: ${response.status} ${response.statusText}`,
        errorText
      );
    }

    // DELETE 등 body 없는 응답 대응
    const text = await response.text();
    if (!text.trim()) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw createError('UNKNOWN_ERROR', 'Invalid Jira response. Check Jira before retrying.');
    }
  } catch (error) {
    if (isJiraError(error)) {
      throw error;
    }
    throw createError('NETWORK_ERROR', 'Failed to connect to Jira', String(error));
  }
}
