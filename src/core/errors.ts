/**
 * 구조화된 Jira 에러 생성·판별.
 */

import type { ErrorCode, JiraError } from './types.js';

export function createError(code: ErrorCode, message: string, details?: string): JiraError {
  return {
    success: false,
    error: { code, message, details },
  };
}

export function isJiraError(e: unknown): e is JiraError {
  return (
    !!e &&
    typeof e === 'object' &&
    (e as any).error != null &&
    (e as any).success === false
  );
}
