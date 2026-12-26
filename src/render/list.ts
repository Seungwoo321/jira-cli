import type { ListIssueRow, ListOutput } from '../core/types.js';

const BACKLOG = 'Backlog';

export function renderList(output: ListOutput): string {
  const { issues, total } = output;
  const lines: string[] = [`Issues (${total})`];

  if (total === 0) {
    lines.push('  (none)');
    return lines.join('\n');
  }

  // 스프린트별 그룹화(스프린트 없으면 백로그).
  const bySprint = new Map<string, ListIssueRow[]>();
  for (const row of issues) {
    const key = row.sprint ?? BACKLOG;
    if (!bySprint.has(key)) bySprint.set(key, []);
    bySprint.get(key)!.push(row);
  }

  // 백로그는 항상 마지막, 나머지는 이름순.
  const sprintNames = [...bySprint.keys()].sort((a, b) => {
    if (a === BACKLOG) return 1;
    if (b === BACKLOG) return -1;
    return a.localeCompare(b);
  });

  for (const sprint of sprintNames) {
    const rows = bySprint.get(sprint)!;
    lines.push('');
    lines.push(`## ${sprint} (${rows.length})`);

    // 상태 카테고리별 그룹화(등장 순서 보존).
    const byCategory = new Map<string, ListIssueRow[]>();
    for (const row of rows) {
      if (!byCategory.has(row.statusCategory)) byCategory.set(row.statusCategory, []);
      byCategory.get(row.statusCategory)!.push(row);
    }

    for (const [category, catRows] of byCategory) {
      lines.push(`  [${category}]`);
      for (const row of catRows) {
        const assignee = row.assignee ? ` @${row.assignee}` : '';
        const due = row.duedate ? ` (due ${row.duedate})` : '';
        lines.push(`    - ${row.key} [${row.status}] ${row.summary}${assignee}${due}`);
      }
    }
  }

  return lines.join('\n');
}
