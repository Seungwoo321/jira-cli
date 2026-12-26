/**
 * 스토리트리 조립 — 순수 함수(I/O 없음). my-tickets 의 트리 섹션 데이터를 만든다.
 *
 * 하위작업은 `sprint in` 에 걸리지 않으므로(스프린트가 직접 할당되지 않음) 부모키
 * 역조회(parent in)로 가져온다. 부모 노드는 그 하위작업들을 자식으로 묶고
 * 롤업(done_cnt/total)을 계산한다 — total·done_cnt 는 done 을 포함해 세되,
 * 화면 표시용 children 은 done 을 제외한다.
 *
 * MY_LEAVES: 내게 배정된 스토리/태스크 중 어떤 부모 맵에도 속하지 않는(하위작업이
 * 없는) 독립 항목.
 */

import type { JiraConfig, JiraIssue } from './types.js';
import type { MyTicketRow, StoryTreeNode } from './types.js';
import { getTeamMemberName } from './members.js';

/** 상태 카테고리 key 로 done 여부를 클라이언트 측에서 판정(JQL 아님). */
export function isDone(issue: JiraIssue): boolean {
  return issue.fields.status.statusCategory.key === 'done';
}

/** 원본 이슈 → my-tickets 정규화 행. assignee 는 team.members 로 해석. */
export function toMyRow(issue: JiraIssue, config: JiraConfig): MyTicketRow {
  const f = issue.fields;
  return {
    key: issue.key,
    summary: f.summary,
    status: f.status.name,
    statusCategory: f.status.statusCategory.name,
    statusCategoryKey: f.status.statusCategory.key,
    issuetype: f.issuetype?.name ?? null,
    assignee: f.assignee
      ? getTeamMemberName(f.assignee.accountId, config, f.assignee.displayName)
      : null,
    parent: f.parent ? { key: f.parent.key, summary: f.parent.fields.summary } : null,
  };
}

export interface StoryTree {
  parents: StoryTreeNode[];
  leaves: MyTicketRow[];
}

/**
 * 트리를 조립한다.
 * @param myItems   내게 배정된 스프린트 내 스토리/태스크(done 제외됨).
 * @param mySubtasks parent in (스프린트 부모키)로 역조회한 내 하위작업(done 포함).
 * @param parentMeta 부모 메타 조회용 이슈(스프린트 이슈와 내 항목) — 부모의 요약/상태/타입 보강.
 */
export function assembleStoryTree(
  myItems: JiraIssue[],
  mySubtasks: JiraIssue[],
  parentMeta: JiraIssue[],
  config: JiraConfig
): StoryTree {
  // 부모키 → 메타(요약/상태/타입) 조회 맵. 스프린트 이슈와 내 항목 모두 활용.
  const metaByKey = new Map<string, JiraIssue>();
  for (const issue of [...parentMeta, ...myItems]) {
    if (!metaByKey.has(issue.key)) metaByKey.set(issue.key, issue);
  }

  // 내 하위작업을 부모키로 그룹핑(부모 없는 하위작업은 트리에 넣지 않음).
  const childrenByParent = new Map<string, JiraIssue[]>();
  for (const st of mySubtasks) {
    const parentKey = st.fields.parent?.key;
    if (!parentKey) continue;
    if (!childrenByParent.has(parentKey)) childrenByParent.set(parentKey, []);
    childrenByParent.get(parentKey)!.push(st);
  }

  // 부모 노드 조립 — 부모키 등장 순서 보존.
  const parents: StoryTreeNode[] = [];
  for (const [parentKey, children] of childrenByParent) {
    const total = children.length;
    const doneCnt = children.filter(isDone).length;
    const meta = metaByKey.get(parentKey);
    // 부모 메타가 없으면 하위작업의 parent 필드(요약)로 폴백.
    const fallbackSummary = children.find((c) => c.fields.parent?.key === parentKey)?.fields.parent
      ?.fields.summary;

    parents.push({
      key: parentKey,
      summary: meta?.fields.summary ?? fallbackSummary ?? parentKey,
      status: meta?.fields.status.name ?? null,
      issuetype: meta?.fields.issuetype?.name ?? null,
      done_cnt: doneCnt,
      total,
      // 화면 표시 children 은 done 제외.
      children: children.filter((c) => !isDone(c)).map((c) => toMyRow(c, config)),
    });
  }

  // MY_LEAVES: 부모 맵에 없는(하위작업을 갖지 않는) 내 스토리/태스크.
  const parentKeys = new Set(childrenByParent.keys());
  const childKeys = new Set(parents.flatMap((p) => p.children.map((c) => c.key)));
  const leaves = myItems
    .filter((item) => !parentKeys.has(item.key) && !childKeys.has(item.key))
    .map((item) => toMyRow(item, config));

  return { parents, leaves };
}
