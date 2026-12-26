import { describe, it, expect } from 'vitest';
import { markdownToAdf, adfToText } from '../src/core/adf.js';

interface AdfNode {
  type: string;
  attrs?: Record<string, any>;
  content?: AdfNode[];
  text?: string;
  marks?: Array<{ type: string; attrs?: Record<string, any> }>;
}

/** Depth-first collect of all nodes whose type matches. */
function findNodes(root: AdfNode | { content: AdfNode[] }, type: string): AdfNode[] {
  const out: AdfNode[] = [];
  const walk = (node: AdfNode) => {
    if (node.type === type) out.push(node);
    for (const child of node.content ?? []) walk(child);
  };
  for (const child of (root as any).content ?? []) walk(child);
  return out;
}

/** Depth-first collect of all text nodes. */
function findTextNodes(root: { content: AdfNode[] }): AdfNode[] {
  const out: AdfNode[] = [];
  const walk = (node: AdfNode) => {
    if (typeof node.text === 'string') out.push(node);
    for (const child of node.content ?? []) walk(child);
  };
  for (const child of root.content ?? []) walk(child);
  return out;
}

describe('adf', () => {
  // markdownToAdf produces a doc envelope.
  it('produces a doc envelope', () => {
    const doc = markdownToAdf('# Title');
    expect(doc.type).toBe('doc');
    expect(doc.version).toBe(1);
    expect(Array.isArray(doc.content)).toBe(true);
  });

  // heading level.
  it('converts an ATX heading to a heading node with level 1', () => {
    const doc = markdownToAdf('# Title');
    expect(doc.content[0].type).toBe('heading');
    expect(doc.content[0].attrs?.level).toBe(1);
  });

  // bullet list with 2 items.
  it('converts a bullet list to bulletList with 2 listItems', () => {
    const doc = markdownToAdf('- a\n- b');
    const lists = findNodes(doc, 'bulletList');
    expect(lists.length).toBe(1);
    const items = (lists[0].content ?? []).filter((n) => n.type === 'listItem');
    expect(items.length).toBe(2);
  });

  // ordered list.
  it('converts an ordered list to orderedList', () => {
    const doc = markdownToAdf('1. a\n2. b');
    const lists = findNodes(doc, 'orderedList');
    expect(lists.length).toBe(1);
    const items = (lists[0].content ?? []).filter((n) => n.type === 'listItem');
    expect(items.length).toBe(2);
  });

  // checkbox list -> taskList with TODO/DONE states and unique localIds.
  it('converts a checkbox list to taskList with unique localIds and correct states', () => {
    const doc = markdownToAdf('- [ ] todo\n- [x] done');

    const taskLists = findNodes(doc, 'taskList');
    expect(taskLists.length).toBe(1);

    const taskItems = findNodes(doc, 'taskItem');
    expect(taskItems.length).toBe(2);
    expect(taskItems[0].attrs?.state).toBe('TODO');
    expect(taskItems[1].attrs?.state).toBe('DONE');

    // localId present on taskList and every taskItem, and unique across the doc.
    const localIds = [taskLists[0], ...taskItems].map((n) => n.attrs?.localId);
    for (const id of localIds) {
      expect(typeof id).toBe('string');
      expect(id.length).toBeGreaterThan(0);
    }
    expect(new Set(localIds).size).toBe(localIds.length);
  });

  // inline link mark.
  it('converts an inline link to a text node with a link mark', () => {
    const doc = markdownToAdf('[text](https://example.org)');
    const textNodes = findTextNodes(doc);
    const linked = textNodes.find((n) => n.text === 'text');
    expect(linked).toBeDefined();
    const linkMark = linked!.marks?.find((m) => m.type === 'link');
    expect(linkMark).toBeDefined();
    expect(linkMark!.attrs?.href).toBe('https://example.org');
  });

  // bold / italic / code inline marks.
  it('converts bold, italic, and code to strong/em/code marks', () => {
    const boldNode = findTextNodes(markdownToAdf('**bold**')).find((n) => n.text === 'bold');
    expect(boldNode?.marks?.some((m) => m.type === 'strong')).toBe(true);

    const italicNode = findTextNodes(markdownToAdf('*italic*')).find((n) => n.text === 'italic');
    expect(italicNode?.marks?.some((m) => m.type === 'em')).toBe(true);

    const codeNode = findTextNodes(markdownToAdf('`code`')).find((n) => n.text === 'code');
    expect(codeNode?.marks?.some((m) => m.type === 'code')).toBe(true);
  });

  // adfToText round-trips visible text.
  it('adfToText extracts visible text', () => {
    const text = adfToText(markdownToAdf('# Title\n\nhello world'));
    expect(text).toContain('Title');
    expect(text).toContain('hello world');
  });
});
