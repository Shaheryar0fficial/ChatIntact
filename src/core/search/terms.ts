/** Query tokenization, normalization, term matching, and highlight regex generation. */
import { wordStems } from './stemming';
import type { Term } from './types';

const WHITESPACE_CHAR = /\s/;
const LETTER_OR_DIGIT = /^[\p{L}\p{N}]$/u;
const REGEX_META = /[.*+?^${}()|[\]\\]/g;

/** Lowercase text and fold Cyrillic `ё` to `е`. */
export function normalize(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е');
}

interface ScannedToken {
  raw: string;
  quoted: boolean;
  excluded: boolean;
}

function scanQueryTokens(query: string, allowNegation: boolean): ScannedToken[] {
  const tokens: ScannedToken[] = [];
  const len = query.length;
  let pos = 0;

  while (pos < len) {
    if (WHITESPACE_CHAR.test(query[pos]!)) {
      pos += 1;
      continue;
    }

    let excluded = false;
    if (allowNegation && query[pos] === '-') {
      const nextPos = pos + 1;
      if (nextPos === len || WHITESPACE_CHAR.test(query[nextPos]!)) {
        tokens.push({ raw: '-', quoted: false, excluded: false });
        pos = nextPos;
        continue;
      }
      excluded = true;
      pos = nextPos;
    }

    if (query[pos] === '"') {
      const closeIdx = query.indexOf('"', pos + 1);
      if (closeIdx >= 0) {
        tokens.push({
          raw: query.slice(pos + 1, closeIdx),
          quoted: true,
          excluded,
        });
        pos = closeIdx + 1;
        continue;
      }
    }

    const start = pos;
    while (pos < len && !WHITESPACE_CHAR.test(query[pos]!)) {
      pos += 1;
    }
    tokens.push({
      raw: query.slice(start, pos),
      quoted: false,
      excluded,
    });
  }

  return tokens;
}

function tokenToTerm(token: ScannedToken, languages: string[] | null): Term | null {
  const cleaned = normalize(token.raw.trim());
  if (cleaned.length === 0) return null;
  const stems = !token.quoted && languages !== null ? wordStems(cleaned, languages) : [];
  return { text: cleaned, stems };
}

/** Parse a search query into normalized terms (with stems for unquoted words when languages are provided). */
export function queryParts(query: string, languages: string[] | null = null): Term[] {
  const result: Term[] = [];
  for (const token of scanQueryTokens(query, false)) {
    const term = tokenToTerm(token, languages);
    if (term !== null) result.push(term);
  }
  return result;
}

/** Parse a refinement query supporting `-word` / `-"phrase"` exclusions. */
export function refineParts(
  query: string,
  languages: string[] | null = null,
): { include: Term[]; exclude: Term[] } {
  const include: Term[] = [];
  const exclude: Term[] = [];
  for (const token of scanQueryTokens(query, true)) {
    const term = tokenToTerm(token, languages);
    if (term === null) continue;
    if (token.excluded) {
      exclude.push(term);
    } else {
      include.push(term);
    }
  }
  return { include, exclude };
}

/** Parse a search query into normalized term strings only. */
export function queryTerms(query: string): string[] {
  return queryParts(query, null).map((term) => term.text);
}

/** Parse a refinement query into normalized include/exclude term strings only. */
export function refineTerms(query: string): { include: string[]; exclude: string[] } {
  const { include, exclude } = refineParts(query, null);
  return {
    include: include.map((term) => term.text),
    exclude: exclude.map((term) => term.text),
  };
}

/** Check whether already-normalized text contains a term literally or via one of its stems at a word start. */
export function holdsTerm(text: string, term: Term): boolean {
  if (text.includes(term.text)) return true;

  for (const stem of term.stems) {
    let from = 0;
    while (true) {
      const idx = text.indexOf(stem, from);
      if (idx < 0) break;
      if (idx === 0 || !LETTER_OR_DIGIT.test(text[idx - 1]!)) {
        return true;
      }
      from = idx + 1;
    }
  }
  return false;
}

function escapeFlexible(text: string): string {
  return text.replace(REGEX_META, '\\$&').replace(/е/g, '[её]');
}

/** Build a regex matching all terms (literal with е/ё equivalence, then stem word-starts) left-to-right. */
export function markPattern(terms: readonly Term[]): RegExp | null {
  if (terms.length === 0) return null;

  const branches: string[] = [];
  for (const term of terms) {
    branches.push(escapeFlexible(term.text));
    for (const stem of term.stems) {
      branches.push(`(?<![\\p{L}\\p{N}])${escapeFlexible(stem)}[\\p{L}\\p{N}]*`);
    }
  }
  return new RegExp(branches.join('|'), 'giu');
}
