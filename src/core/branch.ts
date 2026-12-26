/**
 * 브랜치명에서 Jira 티켓 키를 추출한다.
 *
 * 계정 비종속: 프로젝트 키 패턴을 하드코딩하지 않고 config.branch(patterns /
 * ticketRegex / recommended)에서만 읽는다.
 *
 * 순수/테스트 용이: parseBranch/extractTicketKey 는 브랜치명 + config 만 받는다.
 * git 호출(getCurrentBranch)은 얇게 두고 주입 가능하게(BranchReader) 분리한다.
 */

import { execSync } from 'node:child_process';
import type { JiraConfig, ParsedBranch } from './types.js';
import { createError, isJiraError } from './errors.js';

/** 현재 브랜치명을 반환하는 얇은 함수. 테스트에서 주입한다. */
export type BranchReader = () => string;

function defaultBranchReader(): string {
  try {
    return execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf-8' }).trim();
  } catch {
    throw createError(
      'BRANCH_NO_TICKET',
      'git 저장소가 아니거나 체크아웃된 브랜치가 없습니다',
      'git rev-parse --abbrev-ref HEAD 실패'
    );
  }
}

export function getCurrentBranch(read: BranchReader = defaultBranchReader): string {
  return read();
}

/**
 * 브랜치명을 config.branch.patterns(named group `ticket`/`type`/`desc`)로 파싱한다.
 * 패턴이 모두 실패하면 config.branch.ticketRegex 로 티켓 키만이라도 추출을 시도한다.
 * 티켓 키가 없으면 ticket=null.
 */
export function parseBranch(branchName: string, config: JiraConfig): ParsedBranch {
  const patterns = config.branch?.patterns ?? [];
  for (const pattern of patterns) {
    const match = branchName.match(new RegExp(pattern));
    if (match?.groups?.ticket) {
      return {
        branch: branchName,
        ticket: match.groups.ticket,
        type: match.groups.type ?? null,
        description: match.groups.desc ?? null,
      };
    }
  }

  const ticketRegex = config.branch?.ticketRegex;
  if (ticketRegex) {
    const m = branchName.match(new RegExp(ticketRegex));
    if (m) {
      return { branch: branchName, ticket: m[0], type: null, description: null };
    }
  }

  return { branch: branchName, ticket: null, type: null, description: null };
}

/**
 * 브랜치명에서 티켓 키를 추출한다. 없으면 BRANCH_NO_TICKET 구조화 에러를 던진다.
 * 에러 details 에는 config.branch.recommended 의 권장 브랜치 형식을 안내한다.
 */
export function extractTicketKey(branchName: string, config: JiraConfig): string {
  const parsed = parseBranch(branchName, config);
  if (!parsed.ticket) {
    throw createError(
      'BRANCH_NO_TICKET',
      '현재 브랜치에서 티켓 키를 찾지 못했습니다',
      `Branch: ${branchName}\nRecommended format: ${config.branch?.recommended ?? 'feature/PROJ-1234/short-description'}`
    );
  }
  return parsed.ticket;
}

/**
 * 현재 브랜치를 읽어 티켓 키를 추출한다. 브랜치 읽기 실패나 티켓 부재는
 * BRANCH_NO_TICKET 로 표면화한다.
 */
export function resolveTicketFromBranch(
  config: JiraConfig,
  read: BranchReader = defaultBranchReader
): string {
  let branch: string;
  try {
    branch = getCurrentBranch(read);
  } catch (e) {
    if (isJiraError(e)) throw e;
    throw createError('BRANCH_NO_TICKET', '브랜치명을 읽지 못했습니다', String(e));
  }
  return extractTicketKey(branch, config);
}
