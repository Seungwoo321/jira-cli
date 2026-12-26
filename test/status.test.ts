import { describe, it, expect } from 'vitest';
import {
  normalizeStatus,
  resolveStatusCandidates,
  resolveStatusCategory,
  statusNameMatches,
} from '../src/core/status.js';
import type { JiraConfig } from '../src/core/types.js';

// 계정 비종속: 그룹·후보는 전적으로 config 에서 온다(하드코딩된 한/영 사전 없음).
const config: JiraConfig = {
  jira: {
    site: 'https://jira.example.org',
    project: 'DEMO',
    statusMapping: {
      todo: ['To Do', 'Open', '해야 할 일'],
      in_progress: ['In Progress', '진행 중', '진행중'],
      in_review: ['In Review', '리뷰'],
      done: ['Done', '완료', 'Closed'],
    },
  },
};

describe('resolveStatusCategory', () => {
  // 표시명 완전일치 → 그 그룹.
  it('resolves by exact display-name candidate (한글)', () => {
    expect(resolveStatusCategory(config, '진행중')).toEqual({
      key: 'in_progress',
      values: ['In Progress', '진행 중', '진행중'],
    });
  });

  it('resolves by exact display-name candidate (English, case-insensitive)', () => {
    expect(resolveStatusCategory(config, 'in progress')?.key).toBe('in_progress');
  });

  // 그룹키로 직접 지정.
  it('resolves by group key', () => {
    expect(resolveStatusCategory(config, 'done')?.values).toEqual(['Done', '완료', 'Closed']);
  });

  // 부분일치: 합성 상태명 "진행중(In Progress)" 을 후보로 흡수.
  it('resolves by substring match against a composite site status name', () => {
    expect(resolveStatusCategory(config, '진행중(In Progress)')?.key).toBe('in_progress');
  });

  it('returns null for an unknown status', () => {
    expect(resolveStatusCategory(config, 'Nonexistent Status')).toBeNull();
  });
});

describe('normalizeStatus', () => {
  // 그룹의 첫 후보(기본 Jira 상태명)로 정규화.
  it('normalizes to the first candidate of the matched group', () => {
    expect(normalizeStatus(config, '진행중')).toBe('In Progress');
    expect(normalizeStatus(config, '완료')).toBe('Done');
  });

  it('returns null for an unknown status', () => {
    expect(normalizeStatus(config, 'zzz')).toBeNull();
  });
});

describe('resolveStatusCandidates', () => {
  // 매핑된 후보 상태명 전체를 반환한다.
  it('returns all display-name candidates of the group', () => {
    expect(resolveStatusCandidates(config, '진행중')).toEqual([
      'In Progress',
      '진행 중',
      '진행중',
    ]);
  });

  // 미매칭 입력은 원본만(사이트 고유 상태명 대비).
  it('falls back to the raw input when no group matches', () => {
    expect(resolveStatusCandidates(config, 'Custom State')).toEqual(['Custom State']);
  });
});

describe('statusNameMatches', () => {
  it('matches exactly (case-insensitive)', () => {
    expect(statusNameMatches('In Progress', ['in progress'])).toBe(true);
  });

  // 합성 상태명 부분일치: 후보 "진행중" ⊆ 실제 "진행중(In Progress)".
  it('matches a candidate as a substring of a composite actual name', () => {
    expect(statusNameMatches('진행중(In Progress)', ['진행중'])).toBe(true);
  });

  it('does not match unrelated names', () => {
    expect(statusNameMatches('To Do', ['In Progress'])).toBe(false);
  });
});
