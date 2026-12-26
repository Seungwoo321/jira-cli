/**
 * Jira Basic 인증 정보 해석.
 *
 * 우선순위: 환경변수(JIRA_EMAIL + JIRA_API_TOKEN, 둘 다 필수) > config.auth.
 * config 는 호출부에서 주입한다(여기서 loadConfig 를 호출하지 않는다).
 */

import type { JiraConfig } from './types.js';
import { createError } from './errors.js';

export interface JiraAuth {
  email: string;
  token: string;
}

export function getAuth(config?: JiraConfig, env: NodeJS.ProcessEnv = process.env): JiraAuth {
  // 1. 환경변수 우선 (둘 다 있어야 유효)
  const envEmail = env.JIRA_EMAIL;
  const envToken = env.JIRA_API_TOKEN;
  if (envEmail && envToken) {
    return { email: envEmail, token: envToken };
  }

  // 2. config.auth
  if (config?.auth?.email && config.auth.apiToken) {
    return { email: config.auth.email, token: config.auth.apiToken };
  }

  throw createError(
    'AUTH_MISSING',
    'Jira 인증 정보가 없습니다',
    '환경변수 JIRA_EMAIL + JIRA_API_TOKEN 을 설정하거나 config 에 auth 섹션을 추가하세요:\n  "auth": { "email": "...", "apiToken": "..." }'
  );
}

export function basicAuthHeader(auth: JiraAuth): string {
  return 'Basic ' + Buffer.from(`${auth.email}:${auth.token}`).toString('base64');
}
