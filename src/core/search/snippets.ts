/** Context snippet extraction with match highlighting. */
import { markPattern, normalize } from './terms';
import type { SnippetPiece, Term } from './types';

const LEAD_CONTEXT = 60;
const WINDOW_WIDTH = 220;

/** Build a windowed snippet around the first match, splitting plain and matched spans. */
export function snippet(text: string, terms: readonly (Term | string)[]): SnippetPiece[] {
  const termList: Term[] = terms.map((entry) =>
    typeof entry === 'string' ? { text: entry, stems: [] } : entry,
  );
  const pattern = markPattern(termList);

  const flat = text.replace(/\s+/g, ' ');
  const lower = normalize(flat);

  let firstPos = flat.length;
  if (pattern !== null) {
    pattern.lastIndex = 0;
    const hit = pattern.exec(lower);
    if (hit !== null) {
      firstPos = hit.index;
    }
  }

  const start = Math.max(0, firstPos - LEAD_CONTEXT);
  const end = Math.min(flat.length, start + WINDOW_WIDTH);
  const part = flat.slice(start, end);
  const partLower = lower.slice(start, end);

  const pieces: SnippetPiece[] = [];
  let cursor = 0;

  if (pattern !== null) {
    pattern.lastIndex = 0;
    for (const match of partLower.matchAll(pattern)) {
      const from = match.index ?? 0;
      const to = from + match[0].length;
      if (to <= cursor || to === from) continue;
      if (from > cursor) {
        pieces.push({ text: part.slice(cursor, from), match: false });
      }
      pieces.push({ text: part.slice(Math.max(from, cursor), to), match: true });
      cursor = to;
    }
  }

  if (cursor < part.length) {
    pieces.push({ text: part.slice(cursor), match: false });
  }

  if (start > 0) {
    pieces.unshift({ text: '…', match: false });
  }
  if (end < flat.length) {
    pieces.push({ text: '…', match: false });
  }

  return pieces;
}
