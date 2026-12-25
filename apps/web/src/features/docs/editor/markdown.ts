import type { JSONContent } from '@tiptap/core';

export const CALLOUT_TONES = ['note', 'tip', 'warning', 'danger'] as const;
export type CalloutTone = (typeof CALLOUT_TONES)[number];

export const CALLOUT_LABEL: Record<CalloutTone, string> = {
  note: 'Note',
  tip: 'Tip',
  warning: 'Warning',
  danger: 'Danger',
};

const BLOCK_START = /^(#{1,6}\s|>|-\s|\+\s|\d+[.)]\s|\||```|---|===)/;
const LABEL_TO_TONE = new Map<string, CalloutTone>(
  CALLOUT_TONES.map((tone) => [CALLOUT_LABEL[tone].toLowerCase(), tone]),
);

export function calloutToneOf(label: string): CalloutTone | null {
  return LABEL_TO_TONE.get(label.trim().toLowerCase()) ?? null;
}

function attr(node: JSONContent, name: string): unknown {
  return node.attrs === undefined ? undefined : node.attrs[name];
}

function stringAttr(node: JSONContent, name: string, fallback = ''): string {
  const value = attr(node, name);
  return typeof value === 'string' ? value : fallback;
}

function numberAttr(node: JSONContent, name: string, fallback: number): number {
  const value = attr(node, name);
  return typeof value === 'number' ? value : fallback;
}

function escapeInline(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/([*`[\]])/g, '\\$1')
    .replace(/~~/g, '\\~\\~')
    .replace(/(^|\s)_/g, '$1\\_')
    .replace(/_(\s|$)/g, '\\_$1')
    .replace(/<(?=[a-zA-Z/!?])/g, '\\<');
}

interface InlineMark {
  readonly type: string;
  readonly href: string;
}

interface InlineLeaf {
  readonly text: string;
  readonly marks: readonly InlineMark[];
}

interface Emphasis {
  readonly delimiters: readonly string[];
  readonly tag: string;
}

const MARK_NESTING = [
  'link',
  'highlight',
  'underline',
  'strike',
  'italic',
  'bold',
  'code',
] as const;

const EMPHASIS = new Map<string, Emphasis>([
  ['strike', { delimiters: ['~~'], tag: 'del' }],
  ['italic', { delimiters: ['_', '*'], tag: 'em' }],
  ['bold', { delimiters: ['**'], tag: 'strong' }],
]);

const EDGE_WHITESPACE = /^((?:\\\n|\s)*)([\s\S]*?)((?:\\\n|\s)*)$/;
const STARTS_AT_BOUNDARY = /^(?:$|[\s\p{P}\p{S}])/u;
const ENDS_AT_BOUNDARY = /(?:^|[\s\p{P}\p{S}])$/u;
const STARTS_WITH_PUNCTUATION = /^[\p{P}\p{S}]/u;
const ENDS_WITH_PUNCTUATION = /[\p{P}\p{S}]$/u;

function marksOf(node: JSONContent): readonly InlineMark[] {
  return (node.marks ?? []).map((mark) => {
    const href = mark.attrs?.['href'];
    return { type: mark.type, href: typeof href === 'string' ? href : '' };
  });
}

function leafText(node: JSONContent, marks: readonly InlineMark[]): string {
  if (node.type === 'hardBreak') return '\\\n';
  if (node.type === 'image') return `![${stringAttr(node, 'alt')}](${stringAttr(node, 'src')})`;
  if (node.type === 'mention') return `@${stringAttr(node, 'id', stringAttr(node, 'label'))}`;
  if (node.text === undefined) return inlineOf(node.content);
  return marks.some((mark) => mark.type === 'code') ? node.text : escapeInline(node.text);
}

function sameMark(left: InlineMark, right: InlineMark): boolean {
  return left.type === right.type && left.href === right.href;
}

function runLength(leaves: readonly InlineLeaf[], mark: InlineMark): number {
  const end = leaves.findIndex((leaf) => !leaf.marks.some((other) => sameMark(other, mark)));
  return end === -1 ? leaves.length : end;
}

function outermostMark(leaves: readonly InlineLeaf[]): { mark: InlineMark; length: number } | null {
  let outermost: { mark: InlineMark; length: number } | null = null;
  for (const type of MARK_NESTING) {
    const mark = leaves[0]?.marks.find((candidate) => candidate.type === type);
    if (mark === undefined) continue;
    const length = type === 'code' ? 1 : runLength(leaves, mark);
    if (outermost === null || (type !== 'code' && length > outermost.length)) {
      outermost = { mark, length };
    }
  }
  return outermost;
}

function delimiterParses(delimiter: string, before: string, core: string, after: string): boolean {
  const character = delimiter.charAt(0);
  const touches =
    before.endsWith(character) ||
    after.startsWith(character) ||
    core.startsWith(character) ||
    core.endsWith(character);
  if (touches) return false;
  const opens = ENDS_AT_BOUNDARY.test(before);
  const closes = STARTS_AT_BOUNDARY.test(after);
  if (character === '_') return opens && closes;
  return (
    (opens || !STARTS_WITH_PUNCTUATION.test(core)) && (closes || !ENDS_WITH_PUNCTUATION.test(core))
  );
}

function emphasize(emphasis: Emphasis, before: string, text: string, after: string): string {
  const [, leading = '', core = '', trailing = ''] = EDGE_WHITESPACE.exec(text) ?? [];
  if (core.length === 0) return text;
  const delimiter = emphasis.delimiters.find((candidate) =>
    delimiterParses(candidate, before + leading, core, trailing + after),
  );
  const wrapped =
    delimiter === undefined
      ? `<${emphasis.tag}>${core}</${emphasis.tag}>`
      : `${delimiter}${core}${delimiter}`;
  return `${leading}${wrapped}${trailing}`;
}

function applyMark(mark: InlineMark, before: string, text: string, after: string): string {
  const emphasis = EMPHASIS.get(mark.type);
  if (emphasis !== undefined) return emphasize(emphasis, before, text, after);
  if (mark.type === 'code') return `\`${text}\``;
  if (mark.type === 'underline') return `<u>${text}</u>`;
  if (mark.type === 'highlight') return `<mark>${text}</mark>`;
  return `[${text}](${mark.href})`;
}

function openingOf(leaf: InlineLeaf | undefined): string {
  if (leaf === undefined) return '';
  return leaf.marks.length === 0 || /^\s/.test(leaf.text) ? leaf.text : '*';
}

function inlineRuns(leaves: readonly InlineLeaf[], before: string, after: string): string {
  let out = '';
  let index = 0;
  while (index < leaves.length) {
    const rest = leaves.slice(index);
    const outermost = outermostMark(rest);
    if (outermost === null) {
      out += rest[0]?.text ?? '';
      index += 1;
      continue;
    }
    const { mark, length } = outermost;
    const inside = rest.slice(0, length).map((leaf) => ({
      text: leaf.text,
      marks: leaf.marks.filter((other) => !sameMark(other, mark)),
    }));
    const following = rest[length];
    out += applyMark(
      mark,
      before + out,
      inlineRuns(inside, '>', '<'),
      following === undefined ? after : openingOf(following),
    );
    index += length;
  }
  return out;
}

function inlineOf(nodes: readonly JSONContent[] | undefined): string {
  const leaves = (nodes ?? []).map((node) => {
    const marks = marksOf(node).filter((mark) =>
      MARK_NESTING.some((supported) => supported === mark.type),
    );
    return { text: leafText(node, marks), marks };
  });
  return inlineRuns(leaves, '', '');
}

function guardBlockStart(text: string): string {
  return BLOCK_START.test(text) ? `\\${text}` : text;
}

function prefixLines(text: string, prefix: string, continuation = prefix): string {
  const lines = text.split('\n');
  return lines
    .map((line, index) => {
      const marker = index === 0 ? prefix : continuation;
      return line.length === 0 ? marker.trimEnd() : `${marker}${line}`;
    })
    .join('\n');
}

function cellText(node: JSONContent): string {
  return inlineOf(node.content?.flatMap((child) => child.content ?? []))
    .replace(/\|/g, '\\|')
    .replace(/\n/g, ' ');
}

function tableOf(node: JSONContent): string {
  const rows = node.content ?? [];
  const grid = rows.map((row) => (row.content ?? []).map(cellText));
  const header = grid[0] ?? [];
  if (header.length === 0) return '';
  const divider = header.map(() => '---');
  const body = grid.slice(1);
  const lines = [`| ${header.join(' | ')} |`, `| ${divider.join(' | ')} |`];
  for (const row of body) lines.push(`| ${row.join(' | ')} |`);
  return lines.join('\n');
}

const NESTED_LIST = new Set(['bulletList', 'orderedList', 'taskList']);

function itemBody(item: JSONContent): string {
  let out = '';
  for (const child of item.content ?? []) {
    const block = blockOf(child);
    if (block.length === 0) continue;
    if (out.length === 0) {
      out = block;
      continue;
    }
    out += NESTED_LIST.has(child.type ?? '') ? `\n${block}` : `\n\n${block}`;
  }
  return out;
}

function listOf(node: JSONContent, kind: 'bullet' | 'ordered' | 'task'): string {
  const items = node.content ?? [];
  const start = numberAttr(node, 'start', 1);
  return items
    .map((item, index) => {
      const body = itemBody(item);
      if (kind === 'ordered') return prefixLines(body, `${start + index}. `, '   ');
      if (kind === 'task') {
        const checked = attr(item, 'checked') === true;
        return prefixLines(body, checked ? '- [x] ' : '- [ ] ', '  ');
      }
      return prefixLines(body, '- ', '  ');
    })
    .join('\n');
}

function blockOf(node: JSONContent): string {
  switch (node.type) {
    case 'paragraph':
      return guardBlockStart(inlineOf(node.content));
    case 'heading': {
      const level = Math.min(6, Math.max(1, numberAttr(node, 'level', 1)));
      return `${'#'.repeat(level)} ${inlineOf(node.content)}`;
    }
    case 'codeBlock': {
      const language = stringAttr(node, 'language');
      const text = (node.content ?? [])
        .map((child) => child.text ?? '')
        .join('')
        .replace(/\n+$/, '');
      const fence = '`'.repeat(longestBacktickRun(text) + 1);
      return `${fence}${language}\n${text}\n${fence}`;
    }
    case 'horizontalRule':
      return '---';
    case 'image':
      return `![${stringAttr(node, 'alt')}](${stringAttr(node, 'src')})`;
    case 'blockquote':
      return prefixLines(blocksOf(node.content, '\n\n'), '> ');
    case 'callout': {
      const toneValue = stringAttr(node, 'tone', 'note');
      const tone = CALLOUT_TONES.includes(toneValue as CalloutTone)
        ? (toneValue as CalloutTone)
        : 'note';
      const body = blocksOf(node.content, '\n\n');
      return prefixLines(`**${CALLOUT_LABEL[tone]}**\n${body}`, '> ');
    }
    case 'bulletList':
      return listOf(node, 'bullet');
    case 'orderedList':
      return listOf(node, 'ordered');
    case 'taskList':
      return listOf(node, 'task');
    case 'table':
      return tableOf(node);
    case 'toggleBlock': {
      const [summary, ...rest] = node.content ?? [];
      const title = summary === undefined ? '' : inlineOf(summary.content);
      const body = blocksOf(rest, '\n\n');
      return `<details>\n<summary>${title}</summary>\n\n${body}\n\n</details>`;
    }
    default:
      return blocksOf(node.content, '\n\n');
  }
}

function blocksOf(nodes: readonly JSONContent[] | undefined, separator: string): string {
  if (nodes === undefined) return '';
  return nodes
    .map(blockOf)
    .filter((block) => block.length > 0)
    .join(separator);
}

function longestBacktickRun(text: string): number {
  let longest = 2;
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return longest;
}

function tidy(node: JSONContent, markdown: string): string {
  return node.type === 'codeBlock' ? markdown : markdown.replace(/\n{3,}/g, '\n\n');
}

export function docToMarkdown(doc: JSONContent): string {
  const blocks = (doc.content ?? [])
    .map((node) => tidy(node, blockOf(node)))
    .filter((block) => block.length > 0);
  return `${blocks.join('\n\n')}\n`.replace(/^\n+/, '');
}
