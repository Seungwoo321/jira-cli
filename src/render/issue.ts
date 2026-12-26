import type { IssueOutput } from '../core/types.js';

function indent(text: string, pad: string): string {
  return text
    .split('\n')
    .map((line) => pad + line)
    .join('\n');
}

export function renderIssueCompact(o: IssueOutput): string {
  const lines: string[] = [];

  lines.push(`${o.key}  [${o.status} / ${o.statusCategory}]`);
  lines.push(o.summary);
  lines.push('');

  const meta: string[] = [`Type: ${o.issuetype}`];
  meta.push(`Priority: ${o.priority ?? '-'}`);
  if (o.duedate) meta.push(`Due: ${o.duedate}`);
  lines.push(meta.join('   '));

  lines.push(
    `Assignee: ${o.assignee?.name ?? '(unassigned)'}   ` +
      `Reporter: ${o.reporter?.name ?? '(none)'}`
  );

  if (o.parent) lines.push(`Parent: ${o.parent.key}  ${o.parent.summary}`);
  if (o.labels.length) lines.push(`Labels: ${o.labels.join(', ')}`);

  if (o.description) {
    lines.push('');
    lines.push('Description:');
    lines.push(indent(o.description, '  '));
  }

  if (o.subtasks.length) {
    lines.push('');
    lines.push('Subtasks:');
    for (const st of o.subtasks) {
      lines.push(`  - ${st.key}  [${st.status}]  ${st.summary}`);
    }
  }

  if (o.comments.length) {
    lines.push('');
    lines.push(`Comments (${o.comments.length}):`);
    for (const c of o.comments) {
      lines.push(`  - ${c.author} (${c.created}):`);
      lines.push(indent(c.body, '    '));
    }
  }

  lines.push('');
  lines.push(`URL: ${o.url}`);

  return lines.join('\n');
}
