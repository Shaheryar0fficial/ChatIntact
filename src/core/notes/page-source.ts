/**
 * Reading a note's Markdown back apart: the YAML-ish header, and the body as plain
 * runs of lines and `> [!type]` callouts. Used by both the HTML page and the Word file.
 */

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** True when the link starts with `scheme:` (http, mailto, data, ...). */
export function hasScheme(href: string): boolean {
  return SCHEME.test(href);
}

/** The link text when it is safe to put in a page: web, mail or relative; else null. */
export function safeHref(href: string): string | null {
  const trimmed = href.trim();
  if (/^(?:https?|mailto):/i.test(trimmed)) return trimmed;
  return hasScheme(trimmed) ? null : trimmed;
}

export type Row = [key: string, value: string];

export interface SplitNote {
  /** null when the note has no header. */
  rows: Row[] | null;
  body: string;
}

const HEADER = /^---\n([\s\S]*?)\n---\n/;
const PROPERTY = /^([\w-]+):\s*(.*)$/;

function propertyValue(raw: string): string {
  if (raw === 'null') return '';
  if (raw.startsWith('"')) {
    try {
      return String(JSON.parse(raw));
    } catch {
      return raw;
    }
  }
  return raw.startsWith('[') ? raw.slice(1, -1) : raw;
}

/** Separates the header (as key/value rows, empty values dropped) from the body. */
export function splitNote(markdown: string): SplitNote {
  const header = HEADER.exec(markdown);
  if (!header) return { rows: null, body: markdown };
  const rows: Row[] = [];
  for (const line of (header[1] as string).split('\n')) {
    const parsed = PROPERTY.exec(line);
    if (!parsed) continue;
    const value = propertyValue(parsed[2] as string);
    if (value !== '') rows.push([parsed[1] as string, value]);
  }
  return { rows, body: markdown.slice(header[0].length) };
}

export type BodyPiece =
  { kind: 'plain'; text: string } | { kind: 'callout'; type: string; title: string; inner: string };

const CALLOUT_HEAD = /^> \[!(\w+)\][-+]? ?(.*)$/;

/** Cuts the body into ordinary Markdown and callouts, in order. */
export function splitBody(body: string): BodyPiece[] {
  const pieces: BodyPiece[] = [];
  const lines = body.split('\n');
  let plain: string[] = [];
  const flush = () => {
    if (plain.length > 0) pieces.push({ kind: 'plain', text: plain.join('\n') });
    plain = [];
  };
  for (let at = 0; at < lines.length; at++) {
    const head = CALLOUT_HEAD.exec(lines[at] as string);
    if (!head) {
      plain.push(lines[at] as string);
      continue;
    }
    flush();
    const inner: string[] = [];
    while (at + 1 < lines.length && (lines[at + 1] as string).startsWith('>')) {
      inner.push((lines[++at] as string).replace(/^> ?/, ''));
    }
    pieces.push({
      kind: 'callout',
      type: head[1] as string,
      title: head[2] as string,
      inner: inner.join('\n'),
    });
  }
  flush();
  return pieces;
}
