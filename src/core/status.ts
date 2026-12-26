/**
 * 상태 정규화. 계정 비종속: 상태 그룹과 표시명 후보는 전적으로
 * config.jira.statusMapping 에서 읽는다(하드코딩된 한/영 사전 없음).
 *
 * statusMapping 은 `그룹키 → 표시명 후보[]` 구조다. 예:
 *   { "in_progress": ["In Progress", "진행 중", "진행중"], ... }
 * 사이트마다 실제 상태명이 다르므로(이중언어 합성명 "진행중(In Progress)" 포함)
 * 후보 집합 + 부분일치(statusNameMatches)로 흡수한다.
 */

import type { JiraConfig } from './types.js';

export interface StatusCategory {
  key: string;
  values: string[];
}

/**
 * 입력(그룹키 또는 표시명, 한/영 무관)을 statusMapping 그룹으로 해석한다.
 * 1) 그룹키 완전일치 → 그 그룹
 * 2) 그룹 표시명 후보 완전일치 → 그 그룹
 * 3) 부분일치(합성명 "진행중(In Progress)" ⊇ "진행중") → 그 그룹
 * 매칭 실패 시 null.
 */
export function resolveStatusCategory(config: JiraConfig, input: string): StatusCategory | null {
  const normalized = input.toLowerCase().trim();
  const mapping = config.jira.statusMapping ?? {};

  // 1~2) 완전일치 우선(그룹키 → 표시명)
  for (const [key, values] of Object.entries(mapping)) {
    if (key.toLowerCase() === normalized) return { key, values };
    if (values.some((v) => v.toLowerCase().trim() === normalized)) return { key, values };
  }

  // 3) 부분일치(양방향 substring, 2자 이상)
  for (const [key, values] of Object.entries(mapping)) {
    if (values.some((v) => statusNameMatches(v, [input]) || statusNameMatches(input, [v]))) {
      return { key, values };
    }
  }

  return null;
}

/**
 * 입력을 그룹의 "기본 Jira 상태명"(첫 후보)으로 정규화한다. 매칭 실패 시 null.
 */
export function normalizeStatus(config: JiraConfig, input: string): string | null {
  const category = resolveStatusCategory(config, input);
  return category ? (category.values[0] ?? null) : null;
}

/**
 * 입력에 대응하는 "허용 가능한 상태명" 후보 전체를 반환한다.
 * 그룹으로 해석되면 그 그룹의 모든 표시명 후보를, 아니면 원본 입력만.
 * 입력 자체가 후보에 없으면 끝에 덧붙인다(사이트 고유 상태명 대비).
 */
export function resolveStatusCandidates(config: JiraConfig, input: string): string[] {
  const category = resolveStatusCategory(config, input);
  const candidates = category ? [...category.values] : [];
  if (!candidates.some((c) => c.toLowerCase().trim() === input.toLowerCase().trim())) {
    candidates.push(input);
  }
  return candidates;
}

/**
 * 실제 Jira 상태/전환 이름이 후보 중 하나와 일치하거나 후보를 포함하는지 검사.
 * - 1순위: 완전일치(대소문자 무시)
 * - 2순위: 후보가 실제 이름에 포함 — "한글(English)" 합성 상태명 대응
 *   (예: 후보 "진행중" ⊆ 실제 "진행중(In Progress)")
 */
export function statusNameMatches(actualName: string, candidates: string[]): boolean {
  const actual = actualName.toLowerCase().trim();
  if (candidates.some((c) => c.toLowerCase().trim() === actual)) return true;
  return candidates.some((c) => {
    const cand = c.toLowerCase().trim();
    return cand.length >= 2 && actual.includes(cand);
  });
}
