/**
 * Markdown → Atlassian Document Format(ADF) 변환, 및 ADF → 텍스트 역변환.
 *
 * description / comment 등 ADF 본문을 만드는 모든 커맨드가 공유한다.
 *
 * 지원 문법:
 *   - # ~ ###### heading
 *   - 빈 줄로 구분된 단락(paragraph)
 *   - "- " / "* " bulletList
 *   - "1. " orderedList
 *   - "- [ ]" / "- [x]" taskList (체크박스)
 *   - ``` 로 감싼 codeBlock (언어 지정 가능)
 *   - 인라인: **bold** , *italic* , `code` , [text](url) 링크
 */

export interface AdfNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  text?: string;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
}

export interface AdfDoc {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

/**
 * 한 줄(인라인) 텍스트를 [text](url) 링크 / **bold** / *italic* / `code` 마크가
 * 적용된 text 노드 배열로 변환.
 * ADF는 text=='' 인 노드를 거부하므로 빈 조각은 제거한다.
 * 주: 링크 → **bold** → *italic* → `code` 순으로 매칭하도록 정규식 순서를 유지한다.
 */
function parseInline(text: string): AdfNode[] {
  const nodes: AdfNode[] = [];
  const regex = /(\[([^\]]+)\]\(([^)]+)\))|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(`([^`]+)`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push({ type: 'text', text: text.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      nodes.push({
        type: 'text',
        text: match[2],
        marks: [{ type: 'link', attrs: { href: match[3] } }],
      });
    } else if (match[4] !== undefined) {
      nodes.push({ type: 'text', text: match[5], marks: [{ type: 'strong' }] });
    } else if (match[6] !== undefined) {
      nodes.push({ type: 'text', text: match[7], marks: [{ type: 'em' }] });
    } else if (match[8] !== undefined) {
      nodes.push({ type: 'text', text: match[9], marks: [{ type: 'code' }] });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push({ type: 'text', text: text.slice(lastIndex) });
  }

  const filtered = nodes.filter((n) => n.type !== 'text' || (n.text?.length ?? 0) > 0);
  return filtered.length > 0 ? filtered : [{ type: 'text', text }];
}

export function paragraph(text: string): AdfNode {
  return { type: 'paragraph', content: parseInline(text) };
}

export function heading(text: string, level: number): AdfNode {
  return { type: 'heading', attrs: { level }, content: parseInline(text) };
}

export function bulletList(items: string[]): AdfNode {
  return {
    type: 'bulletList',
    content: items.map((t) => ({
      type: 'listItem',
      content: [paragraph(t)],
    })),
  };
}

export function orderedList(items: string[]): AdfNode {
  return {
    type: 'orderedList',
    attrs: { order: 1 },
    content: items.map((t) => ({
      type: 'listItem',
      content: [paragraph(t)],
    })),
  };
}

/**
 * taskList(체크박스). taskList/taskItem 은 ADF 상 localId 가 필수다.
 * markdownToAdf 호출마다 0부터 부여하는 문서 내 유일 카운터를 쓴다.
 */
let localIdCounter = 0;
function nextLocalId(): string {
  localIdCounter += 1;
  return `task-${localIdCounter}`;
}

export function taskList(items: Array<{ text: string; checked: boolean }>): AdfNode {
  return {
    type: 'taskList',
    attrs: { localId: nextLocalId() },
    content: items.map((it) => ({
      type: 'taskItem',
      attrs: { localId: nextLocalId(), state: it.checked ? 'DONE' : 'TODO' },
      content: parseInline(it.text),
    })),
  };
}

export function codeBlock(text: string, language: string = ''): AdfNode {
  return {
    type: 'codeBlock',
    attrs: { language },
    content: [{ type: 'text', text }],
  };
}

export function markdownToAdf(md: string): AdfDoc {
  const lines = md.split('\n');
  const content: AdfNode[] = [];
  localIdCounter = 0;

  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (trimmed === '') {
      i++;
      continue;
    }

    // codeBlock
    if (trimmed.startsWith('```')) {
      const language = trimmed.substring(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      content.push(codeBlock(codeLines.join('\n'), language));
      i++;
      continue;
    }

    // heading
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      content.push(heading(headingMatch[2], level));
      i++;
      continue;
    }

    // taskList (체크박스) — bulletList 보다 먼저 검사 ("- [ ]" 도 "- " 로 시작하므로)
    if (/^[-*]\s+\[[ xX]\]\s+/.test(trimmed)) {
      const items: Array<{ text: string; checked: boolean }> = [];
      while (i < lines.length) {
        const m = lines[i].trim().match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
        if (!m) break;
        items.push({ checked: m[1].toLowerCase() === 'x', text: m[2] });
        i++;
      }
      content.push(taskList(items));
      continue;
    }

    // orderedList
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      content.push(orderedList(items));
      continue;
    }

    // bulletList
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i++;
      }
      content.push(bulletList(items));
      continue;
    }

    // paragraph (until blank line / heading / list / codeBlock)
    const paragraphLines: string[] = [trimmed];
    i++;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (next === '') break;
      if (/^(#{1,6}\s+|[-*]\s+|\d+\.\s+|```)/.test(next)) break;
      paragraphLines.push(next);
      i++;
    }
    content.push(paragraph(paragraphLines.join(' ')));
  }

  return { type: 'doc', version: 1, content };
}

// ===== ADF → 텍스트 변환 =====

export function adfToText(adf: any): string {
  if (!adf || !adf.content) return '';

  function processNode(node: any): string {
    if (node.type === 'text') {
      return node.text || '';
    }
    if (node.content) {
      return node.content.map(processNode).join('');
    }
    if (node.type === 'hardBreak') {
      return '\n';
    }
    return '';
  }

  return adf.content
    .map((block: any) => {
      const text = processNode(block);
      if (block.type === 'paragraph' || block.type === 'heading') {
        return text + '\n';
      }
      if (block.type === 'bulletList' || block.type === 'orderedList') {
        return (
          block.content
            .map((item: any, i: number) => {
              const prefix = block.type === 'orderedList' ? `${i + 1}. ` : '- ';
              return prefix + processNode(item);
            })
            .join('\n') + '\n'
        );
      }
      if (block.type === 'codeBlock') {
        return '```\n' + text + '\n```\n';
      }
      return text;
    })
    .join('')
    .trim();
}
