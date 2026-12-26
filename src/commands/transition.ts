import { loadConfig } from '../core/config.js';
import { getAuth } from '../core/auth.js';
import { getTransitions, doTransition } from '../core/api/issues.js';
import { createError } from '../core/errors.js';
import { emit, type OutputFormat } from '../output.js';
import { renderTransitionCompact } from '../render/write-result.js';
import type { JiraConfig, JiraTransition } from '../core/types.js';

export interface TransitionOptions {
  /** 대상 이슈 키(positional). */
  key: string;
  /** 대상 상태/전환 이름(positional). config 로 전환명/상태명 후보로 해석한다. */
  target: string;
  format: OutputFormat;
}

/** transition 의 구조화 결과 — 적용 후의 새 상태명. */
export interface TransitionResult {
  key: string;
  status: string;
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

// A write must never inherit fuzzy substring matching from read filters.
function transitionGroups(target: string, config: JiraConfig): string[][] {
  const key = normalize(target);
  if (!key) return [];
  const groups = Object.entries(config.jira.statusMapping ?? {}).filter(([name, aliases]) =>
    [name, ...aliases].some((alias) => normalize(alias) === key)
  );
  if (groups.length > 1) return [];
  const [category, aliases] = groups[0] ?? [target, []];
  const keys = [target, category, ...aliases].map(normalize);
  const actions = Object.entries(config.jira.statusTransitions ?? {})
    .filter(([name, action]) => keys.includes(normalize(name)) && action.trim())
    .map(([, action]) => action);
  return [[target], actions, aliases];
}

export function resolveTransitionCandidates(target: string, config: JiraConfig): string[] {
  return [...new Set(transitionGroups(target, config).flat())];
}

export function resolveTransition(
  transitions: JiraTransition[],
  target: string,
  config: JiraConfig
): string | null {
  for (const group of transitionGroups(target, config)) {
    const names = new Set(group.map(normalize).filter(Boolean));
    const matches = transitions.filter((t) =>
      names.has(normalize(t.name)) || (t.to && names.has(normalize(t.to.name)))
    );
    if (matches.length) return matches.length === 1 ? matches[0].id : null;
  }
  return null;
}

export async function transition(opts: TransitionOptions): Promise<void> {
  const config = loadConfig();
  const auth = getAuth(config);

  // 읽기: 가용 전환 조회(상태를 바꾸지 않는다).
  const transitions = await getTransitions(config.jira.site, opts.key, auth);

  const transitionId = resolveTransition(transitions, opts.target, config);

  // 가드: 매칭 실패면 doTransition(쓰기)을 호출하지 않고 종료한다.
  if (!transitionId) {
    const available = transitions
      .map((t) => t.name)
      .filter((n) => !!n)
      .join(', ');
    throw createError(
      'INVALID_TRANSITION',
      `"${opts.target}" 상태로 전환할 수 없습니다`,
      available.length > 0 ? `가용 전이: ${available}` : '가용 전이가 없습니다'
    );
  }

  // 쓰기: 전환 적용.
  await doTransition(config.jira.site, opts.key, transitionId, auth);

  const matched = transitions.find((t) => t.id === transitionId)!;
  const newStatus = matched.to?.name ?? matched.name;
  const result: TransitionResult = { key: opts.key, status: newStatus };

  if (opts.format === 'compact') {
    console.log(renderTransitionCompact(result));
  } else {
    emit(result, 'json');
  }
}
