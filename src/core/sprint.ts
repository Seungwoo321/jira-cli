/**
 * 스프린트 유틸 — 계정 비종속. 스프린트 커스텀필드 ID·스프린트 객체·모드 판정을
 * 전적으로 config + 이슈 데이터에서 도출한다(사이트 고유 customfield ID 하드코딩 없음).
 *
 * Jira Software 의 스프린트 값은 이슈의 커스텀필드(사이트마다 ID 상이,
 * config.jira.fields.mapping.sprint 로 매핑)에 스프린트 객체 배열로 담긴다.
 * 한 이슈의 배열에는 그 이슈가 거쳐간 스프린트(이력 포함)가 모두 들어있다.
 */

import type { JiraConfig, JiraIssue } from './types.js';

/** state 문자열 상수(Jira Agile). 계정 비종속 판정의 기준값. */
export type SprintState = 'active' | 'future' | 'closed';

export interface SprintObject {
  id?: number;
  name: string;
  state?: string;
  startDate?: string | null;
  endDate?: string | null;
}

export type SprintMode = 'active' | 'pending' | 'none';

/** config.jira.qaBacklogSprintName 미지정 시의 기본 QA 백로그 스프린트 이름. */
export const DEFAULT_QA_BACKLOG_SPRINT_NAME = 'QA Backlog';

/**
 * 스프린트 커스텀필드 ID 를 config 에서 읽는다. 매핑이 없으면 undefined —
 * 반환이 undefined 면 호출부는 스프린트 관련 기능을 건너뛴다.
 */
export function getSprintFieldId(config: JiraConfig): string | undefined {
  return config.jira.fields?.mapping?.sprint;
}

/** QA 백로그 스프린트 이름을 config 에서 읽는다(미지정 시 기본값). */
export function getQaBacklogSprintName(config: JiraConfig): string {
  return config.jira.qaBacklogSprintName ?? DEFAULT_QA_BACKLOG_SPRINT_NAME;
}

/**
 * 한 이슈의 스프린트 필드에서 스프린트 객체 배열을 뽑는다. 필드 미매핑/미포함/빈값이면 [].
 * 순수 함수 — I/O 없음.
 */
export function extractSprintsFromIssue(
  issue: JiraIssue,
  sprintFieldId: string | undefined
): SprintObject[] {
  if (!sprintFieldId) return [];
  const raw = (issue.fields as unknown as Record<string, unknown>)[sprintFieldId];
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s): s is Record<string, unknown> => s !== null && typeof s === 'object')
    .map((s) => ({
      id: typeof s.id === 'number' ? s.id : undefined,
      name: String(s.name ?? ''),
      state: typeof s.state === 'string' ? s.state : undefined,
      startDate: typeof s.startDate === 'string' ? s.startDate : null,
      endDate: typeof s.endDate === 'string' ? s.endDate : null,
    }))
    .filter((s) => s.name.length > 0);
}

/**
 * 여러 이슈에서 스프린트 객체를 모아 이름 기준으로 중복 제거한다.
 * 같은 이름이 여러 번 나오면 state 가 있는(정보량 많은) 쪽을 우선 보존한다.
 */
export function collectSprints(
  issues: JiraIssue[],
  sprintFieldId: string | undefined
): SprintObject[] {
  const byName = new Map<string, SprintObject>();
  for (const issue of issues) {
    for (const sprint of extractSprintsFromIssue(issue, sprintFieldId)) {
      const existing = byName.get(sprint.name);
      if (!existing || (!existing.state && sprint.state)) {
        byName.set(sprint.name, sprint);
      }
    }
  }
  return [...byName.values()];
}

/** startDate 문자열이 today(포함) 이하인지. 파싱 불가/부재면 false. */
function startedByToday(startDate: string | null | undefined, today: Date): boolean {
  if (!startDate) return false;
  const start = new Date(startDate);
  if (Number.isNaN(start.getTime())) return false;
  return start.getTime() <= today.getTime();
}

/**
 * 스프린트 모드 판정(계정 비종속, today 주입으로 결정적):
 *  - active: state=active 스프린트가 하나라도 있음
 *  - pending: active 는 없고, state=future 이며 startDate <= today 인 스프린트가 있음
 *             (시작 버튼 미클릭 상태)
 *  - none: 위 둘 다 아님
 */
export function computeSprintMode(sprints: SprintObject[], today: Date): SprintMode {
  if (sprints.some((s) => s.state === 'active')) return 'active';
  if (sprints.some((s) => s.state === 'future' && startedByToday(s.startDate, today))) {
    return 'pending';
  }
  return 'none';
}

/**
 * 모드별 "타깃 스프린트"(내 작업/트리/미배정 조회 대상)를 고른다.
 *  - active: 활성 스프린트 전부
 *  - pending: startDate <= today 인 future 스프린트(시작 예정) 전부
 *  - none: 없음(트리 섹션 비움)
 */
export function selectTargetSprints(
  sprints: SprintObject[],
  mode: SprintMode,
  today: Date
): SprintObject[] {
  if (mode === 'active') return sprints.filter((s) => s.state === 'active');
  if (mode === 'pending') {
    return sprints.filter((s) => s.state === 'future' && startedByToday(s.startDate, today));
  }
  return [];
}
