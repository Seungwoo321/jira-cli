/**
 * 우선순위 이름 → Jira priority id 해석. 계정 비종속: 매핑은 전적으로
 * config.jira.priorities 에서 읽는다(하드코딩 금지). 사이트마다 id 가 다르다.
 */

import type { JiraConfig } from './types.js';
import { createError } from './errors.js';

/**
 * 우선순위 이름(대소문자 무시)을 config.jira.priorities 로 해석해 priority id 를 돌려준다.
 * 매핑 자체가 없거나 이름을 해석할 수 없으면 CONFIG_ERROR 구조화 에러를 던진다
 * (fetch 전에 실패해야 하므로 순수 함수로 유지 — I/O 없음).
 */
export function resolvePriorityId(name: string, config: JiraConfig): string {
  const priorities = config.jira.priorities;
  if (!priorities || Object.keys(priorities).length === 0) {
    throw createError(
      'CONFIG_ERROR',
      '우선순위 매핑이 없습니다',
      'config.jira.priorities 에 이름→id 매핑을 추가하세요 (예: { "Highest": "1", "High": "2" }).'
    );
  }

  // 정확 일치 우선, 없으면 대소문자 무시 일치.
  if (Object.hasOwn(priorities, name)) return priorities[name];

  const normalized = name.toLowerCase().trim();
  for (const [key, id] of Object.entries(priorities)) {
    if (key.toLowerCase().trim() === normalized) return id;
  }

  throw createError(
    'CONFIG_ERROR',
    `알 수 없는 우선순위: ${name}`,
    `config.jira.priorities 에 정의된 값: ${Object.keys(priorities).join(', ')}`
  );
}
