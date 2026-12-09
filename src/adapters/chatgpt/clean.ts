/** Turning ChatGPT's answer text into plain Markdown: layout tags, citations, markers. */
import type { ContentReference } from './wire';

export interface CitedPage {
  title: string;
  url: string;
  attribution: string | null;
}

export type WritingBlockHook = (id: string, variant: string | null, inner: string) => string;

export interface CleanContext {
  sources: ReadonlyMap<string, CitedPage>;
  references: readonly ContentReference[];
  writingBlock: WritingBlockHook;
}

const BACKSLASH = String.fromCharCode(92);

/** A source as a Markdown link, labelled by its attribution, title or address. */
function linkTo(page: CitedPage): string {
  const label = page.attribution || page.title || page.url;
  const safe = Array.from(label, (c) =>
    c === BACKSLASH || c === '[' || c === ']' ? BACKSLASH + c : c,
  );
  return `[${safe.join('')}](${page.url})`;
}

/** `search3` from `turn0search3`; null when the mark has no such ending. */
function sourceKey(ref: string): string | null {
  return /[A-Za-z_]+\d+$/.exec(ref.replace(/^turn\d+/, ''))?.[0] ?? null;
}

/** `(link, link)` for the sources a list of marks names, each address once. */
function citation(refs: readonly unknown[], sources: ReadonlyMap<string, CitedPage>): string {
  const used = new Set<string>();
  const links: string[] = [];
  for (const ref of refs) {
    if (typeof ref !== 'string') throw new TypeError('A citation mark must be text');
    const key = sourceKey(ref);
    const page = key === null ? undefined : sources.get(key);
    if (!page || used.has(page.url)) continue;
    used.add(page.url);
    links.push(linkTo(page));
  }
  return links.length ? `(${links.join(', ')})` : '';
}

function referenceText(reference: ContentReference): string {
  const alt = reference.alt?.trim();
  if (alt) return alt;
  const links = reference.items.filter((item) => item.url).map((item) => linkTo(item));
  return links.length ? `(${links.join(', ')})` : '';
}

const LAYOUT_TAG = /<\/?(?:row|box|text|button|icon)\b(?:[^>"{]|"[^"]*"|\{[^}]*\})*>/g;
const FENCE_START = /^\s*(?:```|~~~)/;

/** Takes the layout tags of rich answers out, keeping their text on lines of its own. */
export function flattenLayout(markdown: string): string {
  let depth = 0;
  let fenced = false;
  const out: string[] = [];

  for (const line of markdown.split('\n')) {
    if (depth === 0 && FENCE_START.test(line)) fenced = !fenced;
    const tags = fenced ? [] : (line.match(LAYOUT_TAG) ?? []);
    if (tags.length === 0 && depth === 0) {
      out.push(line);
      continue;
    }
    const startedInside = depth > 0;
    for (const tag of tags) {
      const grouping = /^<\/?(?:row|box)\b/.test(tag);
      if (tag.startsWith('</')) {
        if (grouping) depth = Math.max(0, depth - 1);
      } else if (grouping && !tag.endsWith('/>')) {
        depth += 1;
      }
    }
    const text = line.replace(LAYOUT_TAG, '').trim();
    if ((startedInside || depth > 0) && text) out.push('', text, '');
    else out.push(text);
  }
  return out.join('\n');
}

const PRIVATE_MARK = /([^]*)?([^]*)/g;

function privateMark(kind: string, body: string, sources: ReadonlyMap<string, CitedPage>): string {
  if (kind === 'cite') return citation(body.split(''), sources);
  if (kind !== 'entity') return '';
  try {
    const parts = JSON.parse(body) as unknown;
    const shown = Array.isArray(parts) ? (parts as unknown[])[1] : undefined;
    return typeof shown === 'string' ? shown : '';
  } catch {
    return '';
  }
}

function citeTag(listText: string, sources: ReadonlyMap<string, CitedPage>): string {
  try {
    return citation(JSON.parse(listText) as unknown[], sources);
  } catch {
    return '';
  }
}

/** The answer as clean Markdown. */
export function cleanAnswer(markdown: string, context: CleanContext): string {
  let result = flattenLayout(markdown);

  for (const reference of context.references) {
    if (reference.matched_text.includes('')) {
      result = result.split(reference.matched_text).join(referenceText(reference));
    }
  }

  result = result.replace(
    /<WritingBlock\b([^>]*)>([\s\S]*?)<\/WritingBlock>/g,
    (_all, attributes: string, inner: string) => {
      const id = /\bid="([^"]*)"/.exec(attributes)?.[1] ?? '';
      const variant = /variant="([^"]*)"/.exec(attributes)?.[1] ?? null;
      return context.writingBlock(id, variant, inner);
    },
  );
  result = result.replace(/<Cite\s+refs=\{(\[[^\]]*\])\}\s*\/>/g, (_all, list: string) =>
    citeTag(list, context.sources),
  );
  result = result.replace(/<Entity\b[\s\S]*?\/>/g, (tag) => /value="([^"]*)"/.exec(tag)?.[1] ?? '');
  result = result.replace(/<FileCite\b[\s\S]*?\/>/g, '');
  result = result.replace(PRIVATE_MARK, (_all, kind: string, body: string) =>
    privateMark(kind, body, context.sources),
  );
  result = result.replace(/\[([^\]]*)\]\(sandbox:[^\s)]+\)/g, '$1');

  return result
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The sandbox files an answer mentions: linked ones first, then quoted ones, each once. */
export function sandboxPaths(markdown: string): string[] {
  const linked = [...markdown.matchAll(/\[[^\]]*\]\(sandbox:([^\s)]+)\)/g)].map((m) => m[1]!);
  const quoted = [...markdown.matchAll(/["'`]sandbox:([^\s"'`]+)["'`]/g)].map((m) => m[1]!);
  return [...new Set([...linked, ...quoted])];
}
