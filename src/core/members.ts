/**
 * 팀 멤버 해석. 계정 비종속: 멤버 목록은 전적으로 config.team.members 에서 읽는다.
 */

import type { JiraConfig, TeamMember } from './types.js';

/**
 * 이름/별칭/Jira 표시명으로 팀 멤버를 찾는다(대소문자 무시).
 * 매칭 우선순위: name → jira → aliases.
 */
export function findTeamMember(config: JiraConfig, nameOrAlias: string): TeamMember | null {
  const normalized = nameOrAlias.toLowerCase().trim();

  for (const member of config.team?.members ?? []) {
    if (member.name.toLowerCase() === normalized) return member;
    if (member.jira?.toLowerCase() === normalized) return member;
    if (member.aliases?.some((a) => a.toLowerCase() === normalized)) return member;
  }

  return null;
}

/**
 * accountId 를 팀 멤버 이름으로 해석한다. 매핑이 없으면 fallback(보통 Jira
 * displayName), 그것도 없으면 accountId 를 그대로 돌려준다.
 */
export function getTeamMemberName(
  accountId: string,
  config: JiraConfig,
  fallback?: string
): string {
  const member = (config.team?.members ?? []).find((m) => m.accountId === accountId);
  return member?.name ?? fallback ?? accountId;
}
