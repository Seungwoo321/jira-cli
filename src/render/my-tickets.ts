import type { MyTicketRow, MyTicketsOutput, StoryTreeNode } from '../core/types.js';

function rowLine(row: MyTicketRow, indent: string): string {
  const assignee = row.assignee ? ` @${row.assignee}` : '';
  return `${indent}- ${row.key} [${row.status}] ${row.summary}${assignee}`;
}

function renderParent(node: StoryTreeNode, lines: string[]): void {
  const type = node.issuetype ? `${node.issuetype} ` : '';
  const status = node.status ? ` [${node.status}]` : '';
  lines.push(`  * ${node.key} ${type}(${node.done_cnt}/${node.total})${status} ${node.summary}`);
  for (const child of node.children) {
    lines.push(rowLine(child, '      '));
  }
}

export function renderMyTickets(output: MyTicketsOutput): string {
  const { sprintMode, sprints, tree, qaBacklog, unassigned } = output;
  const lines: string[] = [];

  // ── 현재 스프린트 헤더 + 모드 경고 ──────────────────────────────────
  const sprintNames = sprints.map((s) => s.name).join(', ');
  if (sprintMode === 'active') {
    lines.push(`# Active sprint: ${sprintNames}`);
  } else if (sprintMode === 'pending') {
    lines.push(`# Pending sprint: ${sprintNames}`);
    lines.push('! WARNING: sprint start date has passed but it is not started yet (start button not clicked).');
  } else {
    lines.push('# No active or pending sprint');
  }

  // ── 스토리트리 ──────────────────────────────────────────────────────
  if (sprintMode !== 'none' && (tree.parents.length > 0 || tree.leaves.length > 0)) {
    lines.push('');
    lines.push('## Story tree');
    for (const parent of tree.parents) {
      renderParent(parent, lines);
    }
    if (tree.leaves.length > 0) {
      lines.push('  [Independent stories/tasks]');
      for (const leaf of tree.leaves) {
        lines.push(rowLine(leaf, '    '));
      }
    }
  }

  // ── QA 백로그 (없으면 섹션 자체를 생략) ─────────────────────────────
  if (qaBacklog) {
    lines.push('');
    lines.push(`## QA backlog (${qaBacklog.sprintName})`);
    lines.push('  [In Progress]');
    if (qaBacklog.inProgress.length === 0) lines.push('    (none)');
    for (const row of qaBacklog.inProgress) lines.push(rowLine(row, '    '));
    lines.push('  [To Do]');
    if (qaBacklog.toDo.length === 0) lines.push('    (none)');
    for (const row of qaBacklog.toDo) lines.push(rowLine(row, '    '));
  }

  // ── 미배정 참고 ─────────────────────────────────────────────────────
  if (unassigned.length > 0) {
    lines.push('');
    lines.push(`## Unassigned (reference) (${unassigned.length})`);
    for (const row of unassigned) lines.push(rowLine(row, '    '));
  }

  // ── 푸터 ────────────────────────────────────────────────────────────
  const parentCount = tree.parents.length;
  const leafCount = tree.leaves.length;
  lines.push('');
  lines.push(`-- ${parentCount} stories, ${leafCount} independent, ${unassigned.length} unassigned`);

  return lines.join('\n');
}
