/**
 * 이슈 관련 Jira API.
 */

import type { JiraAuth } from '../auth.js';
import type {
  JiraIssue,
  JiraSearchResponse,
  JiraTransition,
  JiraTransitionsResponse,
} from '../types.js';
import type { AdfDoc } from '../adf.js';
import { callJiraApi } from '../client.js';
import { createError } from '../errors.js';

function createdValue(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw createError('UNKNOWN_ERROR', 'Missing Jira write result. Check Jira before retrying.');
  }
  return value;
}

/**
 * 단일 이슈를 조회한다(GET /rest/api/3/issue/{key}?fields=...).
 * 요청 필드는 호출부에서 config.jira.fields.default 로 결정해 넘긴다(계정 비종속).
 */
export async function getIssue(
  baseUrl: string,
  key: string,
  auth: JiraAuth,
  fields: string[],
  fetchImpl?: typeof fetch
): Promise<JiraIssue> {
  const params = new URLSearchParams({ fields: fields.join(',') });
  return callJiraApi<JiraIssue>(
    baseUrl,
    'GET',
    `/rest/api/3/issue/${encodeURIComponent(key)}?${params.toString()}`,
    auth,
    undefined,
    fetchImpl
  );
}

/**
 * JQL 로 이슈를 검색한다(GET /rest/api/3/search/jql?jql&fields&maxResults).
 * nextPageToken 기반 페이지네이션으로 maxResults 개까지 모아 반환한다.
 * 요청 필드는 호출부에서 config 로 결정해 넘긴다(계정 비종속).
 */
export async function searchIssues(
  baseUrl: string,
  jql: string,
  auth: JiraAuth,
  fields: string[],
  maxResults = 50,
  fetchImpl?: typeof fetch
): Promise<JiraIssue[]> {
  const all: JiraIssue[] = [];
  let nextPageToken: string | undefined;

  while (true) {
    const params = new URLSearchParams({
      jql,
      fields: fields.join(','),
      maxResults: String(maxResults),
    });
    if (nextPageToken) params.set('nextPageToken', nextPageToken);

    const res = await callJiraApi<JiraSearchResponse>(
      baseUrl,
      'GET',
      `/rest/api/3/search/jql?${params.toString()}`,
      auth,
      undefined,
      fetchImpl
    );

    all.push(...(res.issues ?? []));

    // 다음 페이지가 없거나 상한에 도달하면 종료.
    if (!res.nextPageToken || all.length >= maxResults) break;
    nextPageToken = res.nextPageToken;
  }

  return all.slice(0, maxResults);
}

/**
 * 이슈를 생성한다(POST /rest/api/3/issue, body `{ fields }`).
 * fields 조립(project/issuetype/summary/description/labels/priority/parent/assignee/epicLink)은
 * 호출부(buildCreateFields)가 config 로 결정해 넘긴다 — 이 함수는 결정적 전송만 담당한다(계정 비종속).
 * @returns 생성된 이슈의 { id, key }
 */
export async function createIssue(
  baseUrl: string,
  fields: Record<string, unknown>,
  auth: JiraAuth,
  fetchImpl?: typeof fetch
): Promise<{ id: string; key: string }> {
  const res = await callJiraApi<{ id: string; key: string; self: string }>(
    baseUrl,
    'POST',
    '/rest/api/3/issue',
    auth,
    { fields },
    fetchImpl
  );
  return { id: createdValue(res?.id), key: createdValue(res?.key) };
}

/**
 * 이슈의 가용 전환 목록을 조회한다(GET /rest/api/3/issue/{key}/transitions).
 * 읽기 전용 — 상태를 변경하지 않는다. 봉투(`.transitions`)를 벗겨 배열만 반환한다.
 * 어떤 전환을 고를지(대상 상태명 해석·매칭)는 호출부(resolveTransition)가 config 로
 * 결정한다 — 이 함수는 결정적 조회만 담당한다(계정 비종속).
 */
export async function getTransitions(
  baseUrl: string,
  key: string,
  auth: JiraAuth,
  fetchImpl?: typeof fetch
): Promise<JiraTransition[]> {
  const res = await callJiraApi<JiraTransitionsResponse>(
    baseUrl,
    'GET',
    `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`,
    auth,
    undefined,
    fetchImpl
  );
  return res.transitions ?? [];
}

/**
 * 이슈에 전환을 적용한다(POST /rest/api/3/issue/{key}/transitions, body `{transition:{id}}`).
 * 쓰기 작업 — 대상 전환 id 는 호출부가 resolveTransition 으로 해석해 넘긴다. 매칭 실패 시엔
 * 호출부가 INVALID_TRANSITION 으로 먼저 종료하므로 이 POST 에 도달하지 않는다(계정 비종속).
 */
export async function doTransition(
  baseUrl: string,
  key: string,
  transitionId: string,
  auth: JiraAuth,
  fetchImpl?: typeof fetch
): Promise<void> {
  await callJiraApi<void>(
    baseUrl,
    'POST',
    `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`,
    auth,
    { transition: { id: transitionId } },
    fetchImpl
  );
}

/**
 * 이슈에 워크로그를 추가한다(POST /rest/api/3/issue/{key}/worklog?adjustEstimate=auto).
 * body(`{ timeSpent, started?, comment? }`)는 호출부에서 config/입력으로 조립해 넘긴다 —
 * 이 함수는 결정적 전송만 담당한다(계정 비종속). adjustEstimate=auto 로 잔여추정치를 자동 차감한다.
 * @returns 생성된 worklog 의 { id }
 */
export async function addWorklog(
  baseUrl: string,
  key: string,
  body: Record<string, unknown>,
  auth: JiraAuth,
  fetchImpl?: typeof fetch
): Promise<{ id: string }> {
  const res = await callJiraApi<{ id: string }>(
    baseUrl,
    'POST',
    `/rest/api/3/issue/${encodeURIComponent(key)}/worklog?adjustEstimate=auto`,
    auth,
    body,
    fetchImpl
  );
  return { id: createdValue(res?.id) };
}

/**
 * 두 이슈 사이에 링크를 만든다(POST /rest/api/3/issueLink).
 * body(`{ type:{name}, inwardIssue:{key}, outwardIssue:{key} }`)는 호출부에서 config 허용목록으로
 * 검증·조립해 넘긴다 — 이 함수는 결정적 전송만 담당한다(계정 비종속). issueLink 는 201 빈 본문으로
 * 응답하므로 반환값이 없다(호출부가 입력으로 결과를 합성한다).
 */
export async function createIssueLink(
  baseUrl: string,
  body: {
    type: { name: string };
    inwardIssue: { key: string };
    outwardIssue: { key: string };
  },
  auth: JiraAuth,
  fetchImpl?: typeof fetch
): Promise<void> {
  await callJiraApi<void>(baseUrl, 'POST', '/rest/api/3/issueLink', auth, body, fetchImpl);
}

/**
 * 이슈에 코멘트를 추가한다(POST /rest/api/3/issue/{key}/comment, body `{body: <ADF>}`).
 * 본문(ADF)은 호출부에서 markdownToAdf 로 조립해 넘긴다 — 이 함수는 결정적 전송만 담당한다.
 * @returns 생성된 코멘트의 { id }
 */
export async function addComment(
  baseUrl: string,
  key: string,
  adfBody: AdfDoc,
  auth: JiraAuth,
  fetchImpl?: typeof fetch
): Promise<{ id: string }> {
  const res = await callJiraApi<{ id: string }>(
    baseUrl,
    'POST',
    `/rest/api/3/issue/${encodeURIComponent(key)}/comment`,
    auth,
    { body: adfBody },
    fetchImpl
  );
  return { id: createdValue(res?.id) };
}
