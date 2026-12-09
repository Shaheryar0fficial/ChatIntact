/** Parsers for saved chat notes in Markdown, JSON, HTML, and Word (.docx) formats. */
import { unzipSync } from 'fflate';
import { noteFormatOf } from './kinds';
import { headingRole, isSectionTitle, noteFrom, plainText, platformOf } from './prose';
import type { NoteMessage, ParsedNote } from './types';
import { collectWordParagraphs, decodeUtf8, wordFragmentText } from './xml';

const FRONT_MATTER_LINE = /^([\w-]+):\s*(.*)$/;
const AI_CHAT_TAG = /\bai-chat\b/;
const FENCE_LINE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING_LINE = /^(?:##|####) (.+)$/;
const STAMPED_HEADING_END = / · \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

const WORD_FIRST_TABLE = /<w:tbl(?:\s[^>]*)?>([\s\S]*?)<\/w:tbl>/;
const WORD_ROW = /<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g;
const WORD_CELL = /<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/g;
const WORD_PSTYLE = /<w:pStyle w:val="(\w+)"\s*\/>/;

function parseFrontMatter(block: string): Map<string, string> {
  const props = new Map<string, string>();
  for (const line of block.split('\n')) {
    const match = FRONT_MATTER_LINE.exec(line);
    if (!match) continue;
    const key = match[1]!;
    const rawValue = match[2]!;
    if (rawValue === 'null') continue;
    let value = rawValue;
    if (rawValue.startsWith('"')) {
      try {
        value = JSON.parse(rawValue) as string;
      } catch {
        value = rawValue;
      }
    }
    props.set(key, value);
  }
  return props;
}

interface OpenFence {
  marker: string;
  width: number;
}

interface PendingMessage {
  role: NoteMessage['role'];
  time: string | null;
  lines: string[];
}

function parseMarkdownMessages(body: string): NoteMessage[] {
  const messages: NoteMessage[] = [];
  let fence: OpenFence | null = null;
  let draft: PendingMessage | null = null;

  const commitDraft = (): void => {
    if (draft === null) return;
    messages.push({
      role: draft.role,
      time: draft.time,
      text: plainText(draft.lines.join('\n')),
    });
    draft = null;
  };

  for (const line of body.split('\n')) {
    const fenceHit = FENCE_LINE.exec(line);
    if (fenceHit) {
      const run = fenceHit[1]!;
      const trailing = fenceHit[2]!;
      const ch = run[0]!;
      if (fence === null) {
        fence = { marker: ch, width: run.length };
      } else if (ch === fence.marker && run.length >= fence.width && trailing.trim() === '') {
        fence = null;
      }
      if (draft !== null) draft.lines.push(line);
      continue;
    }

    const headingHit = HEADING_LINE.exec(line);
    const headingText = headingHit ? headingHit[1]! : null;

    if (fence !== null) {
      const breaksFence =
        headingText !== null &&
        ((STAMPED_HEADING_END.test(headingText) && headingRole(headingText) !== null) ||
          isSectionTitle(headingText));
      if (!breaksFence) {
        if (draft !== null) draft.lines.push(line);
        continue;
      }
      fence = null;
    }

    if (headingText !== null) {
      const speaker = headingRole(headingText);
      if (speaker !== null) {
        commitDraft();
        draft = { role: speaker.role, time: speaker.time, lines: [] };
        continue;
      }
      if (isSectionTitle(headingText)) {
        commitDraft();
        continue;
      }
    }

    if (draft !== null) draft.lines.push(line);
  }

  commitDraft();
  return messages;
}

/** Parse a Markdown chat note with YAML front matter. */
export function parseMarkdownNote(text: string): ParsedNote | null {
  if (!text.startsWith('---\n')) return null;
  const closing = text.indexOf('\n---\n', 4);
  if (closing < 0) return null;

  const props = parseFrontMatter(text.slice(4, closing));
  if (!AI_CHAT_TAG.test(props.get('tags') ?? '')) return null;

  const messages = parseMarkdownMessages(text.slice(closing + 5));
  return noteFrom(props, messages);
}

interface RawJsonBlock {
  markdown?: string;
  query?: string;
  name?: string;
  output?: string;
}

interface RawJsonMessage {
  role?: unknown;
  createdAt?: string | null;
  blocks?: RawJsonBlock[];
}

interface RawJsonConversation {
  platform?: string | null;
  title?: string;
  url?: string | null;
  project?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  messages?: RawJsonMessage[];
}

interface RawJsonDocument {
  format: unknown;
  conversation: RawJsonConversation | null | undefined;
}

function blockToText(block: RawJsonBlock): string {
  if (block.markdown !== undefined && block.markdown !== null) return block.markdown;
  if (block.query !== undefined && block.query !== null) return block.query;
  const parts: string[] = [];
  if (block.name) parts.push(block.name);
  if (block.output) parts.push(block.output);
  return parts.join('\n');
}

/** Parse a ChatIntact JSON conversation export. */
export function parseJsonNote(text: string): ParsedNote | null {
  let doc: RawJsonDocument;
  try {
    doc = JSON.parse(text) as RawJsonDocument;
  } catch {
    return null;
  }

  // Intentionally direct property read so null documents throw TypeError per spec.
  if (doc.format !== 'chatintact/conversation@1' || !doc.conversation) return null;
  const conv = doc.conversation;
  const platform = platformOf(conv.platform);
  if (platform === null) return null;

  const rawMessages = conv.messages ?? [];
  const messages: NoteMessage[] = rawMessages.map((entry) => {
    const blocks = entry.blocks ?? [];
    const combined = blocks.map(blockToText).join('\n\n');
    return {
      role: entry.role === 'user' ? 'user' : 'assistant',
      time: entry.createdAt ?? null,
      text: plainText(combined),
    };
  });

  return {
    title: conv.title ?? '',
    platform,
    url: conv.url ?? null,
    project: conv.project ?? null,
    created: conv.createdAt ?? null,
    updated: conv.updatedAt ?? null,
    messages,
  };
}

/** Parse an exported HTML chat note. */
export function parseHtmlNote(html: string): ParsedNote | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const props = new Map<string, string>();

  for (const row of doc.querySelectorAll('table.properties tr')) {
    const cells = row.querySelectorAll('td');
    const key = cells[0]?.textContent ?? '';
    if (key.length > 0) {
      props.set(key, cells[1]?.textContent ?? '');
    }
  }
  if (!props.has('platform')) return null;

  const container = doc.querySelector('main') ?? doc.body;
  const messages: NoteMessage[] = [];
  let active: NoteMessage | null = null;

  for (const child of Array.from(container.children)) {
    const tag = child.tagName.toLowerCase();
    const content = child.textContent ?? '';
    if (tag === 'h2' || tag === 'h4') {
      const speaker = headingRole(content);
      if (speaker !== null) {
        active = { role: speaker.role, time: speaker.time, text: '' };
        messages.push(active);
        continue;
      }
      if (tag === 'h2' && isSectionTitle(content)) {
        active = null;
        continue;
      }
    }
    if (active !== null && !child.classList.contains('properties')) {
      const piece = content.trim();
      active.text = active.text.length > 0 ? `${active.text}\n\n${piece}` : piece;
    }
  }

  return noteFrom(props, messages);
}

function readWordProperties(xml: string): { props: Map<string, string>; bodyStart: number } | null {
  const tableHit = WORD_FIRST_TABLE.exec(xml);
  if (!tableHit) return null;

  const props = new Map<string, string>();
  const tableInner = tableHit[1] ?? '';
  WORD_ROW.lastIndex = 0;
  let rowHit: RegExpExecArray | null;
  while ((rowHit = WORD_ROW.exec(tableInner)) !== null) {
    const rowInner = rowHit[1] ?? '';
    const cells: string[] = [];
    WORD_CELL.lastIndex = 0;
    let cellHit: RegExpExecArray | null;
    while ((cellHit = WORD_CELL.exec(rowInner)) !== null) {
      cells.push(wordFragmentText(cellHit[1] ?? ''));
    }
    const key = cells[0] ?? '';
    if (key.length > 0) {
      props.set(key, cells[1] ?? '');
    }
  }

  const endTag = xml.indexOf('</w:tbl>');
  const bodyStart = endTag >= 0 ? endTag + '</w:tbl>'.length : xml.length;
  return { props, bodyStart };
}

/** Parse an exported Word (.docx) chat note. */
export function parseDocxNote(bytes: Uint8Array): ParsedNote | null {
  let archive: Record<string, Uint8Array>;
  try {
    archive = unzipSync(bytes, { filter: (file) => file.name === 'word/document.xml' });
  } catch {
    return null;
  }
  const entry = archive['word/document.xml'];
  if (!entry) return null;

  const xml = decodeUtf8(entry);
  const tableInfo = readWordProperties(xml);
  if (tableInfo === null || !tableInfo.props.has('platform')) return null;

  const bodyXml = xml.slice(tableInfo.bodyStart);
  const messages: NoteMessage[] = [];
  let active: NoteMessage | null = null;

  for (const paraInner of collectWordParagraphs(bodyXml)) {
    const styleHit = WORD_PSTYLE.exec(paraInner);
    const style = styleHit ? styleHit[1]! : '';
    const text = wordFragmentText(paraInner);

    if (style === 'Heading2' || style === 'Heading4') {
      const speaker = headingRole(text);
      if (speaker !== null) {
        active = { role: speaker.role, time: speaker.time, text: '' };
        messages.push(active);
        continue;
      }
      if (style === 'Heading2' && isSectionTitle(text)) {
        active = null;
        continue;
      }
    }

    if (active !== null && text.length > 0) {
      active.text = active.text.length > 0 ? `${active.text}\n${text}` : text;
    }
  }

  return noteFrom(tableInfo.props, messages);
}

/** Dispatch note parsing based on filename extension. */
export function parseNote(name: string, bytes: Uint8Array): ParsedNote | null {
  switch (noteFormatOf(name)) {
    case 'markdown':
      return parseMarkdownNote(decodeUtf8(bytes));
    case 'json':
      return parseJsonNote(decodeUtf8(bytes));
    case 'html':
      return parseHtmlNote(decodeUtf8(bytes));
    case 'docx':
      return parseDocxNote(bytes);
    default:
      return null;
  }
}
