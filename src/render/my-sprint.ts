import type { MySprintOutput, MySprintRow } from '../core/types.js';

function rowLine(row: MySprintRow, mark: string): string {
  const assignee = row.assignee ? ` @${row.assignee}` : '';
  const priority = row.priority ? ` (${row.priority})` : '';
  return `  - ${row.key} [${row.status}]${priority}${mark} ${row.summary}${assignee}`;
}

export function renderMySprint(output: MySprintOutput): string {
  const { activeSprint, current, carryover, carriedKeys } = output;
  const lines: string[] = [];

  // ── 활성 스프린트 없음 ──────────────────────────────────────
  if (activeSprint === null) {
    lines.push('# No active sprint');
    if (output.diagnostic) lines.push(`! ${output.diagnostic}`);
    return lines.join('\n');
  }

  // ── active 스프린트 헤더 ────────────────────────────────────────────
  lines.push(`# Active sprint: ${activeSprint.name}`);

  // ── Current(내 배정 — 이월 항목은 [carryover] 로 표시) ──────────────
  lines.push('');
  lines.push(`## Current (${current.length})`);
  if (current.length === 0) lines.push('  (none)');
  for (const row of current) {
    lines.push(rowLine(row, row.carriedOver ? ' [carryover]' : ''));
  }

  // ── Carryover(이전 스프린트 미완료 — 현재 스프린트에 남은 항목 표시) ─
  lines.push('');
  lines.push(`## Carryover (${carryover.length})`);
  if (carryover.length === 0) lines.push('  (none)');
  for (const row of carryover) {
    lines.push(rowLine(row, row.carriedOver ? ' [in current sprint]' : ''));
  }

  // ── 푸터 ────────────────────────────────────────────────────────────
  lines.push('');
  lines.push(
    `-- ${current.length} current, ${carryover.length} carryover, ${carriedKeys.length} carried into current`
  );

  return lines.join('\n');
}
