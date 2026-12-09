/** Safe file and folder names, the same on Windows, macOS and Linux. */
import { clipAtWord, clipGraphemes, trimEdges } from './text-cut';

/** Length limits shared by the folder and file naming below. */
const LIMITS = { title: 80, path: 180, titleFloor: 12, extension: 16 } as const;

/** Longest chat title used in a folder name. */
export const TITLE_LIMIT: number = LIMITS.title;
/** Longest path (from the export root) a saved chat may need. */
export const PATH_LIMIT: number = LIMITS.path;
/** A title is never shortened below this to fit the path limit. */
export const TITLE_FLOOR: number = LIMITS.titleFloor;

const DEVICE_STEM = /^((?:con|prn|aux|nul)|(?:com|lpt)[1-9])(?=\.|$)/i;

/** Windows can't use device names like `con` or `nul.txt`; add `_` after the stem. */
export function avoidDeviceName(name: string): string {
  return name.replace(DEVICE_STEM, '$1_');
}

// Tab, newline, carriage return, vertical tab, form feed read as spaces; the rest is unsafe.
const AS_SPACE = new Set(['\t', '\n', '\r', '\v', '\f']);
const FORBIDDEN = new Set(['\\', '/', ':', '*', '?', '"', '<', '>', '|']);

function isUnsafe(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return FORBIDDEN.has(char) || code < 0x20 || (code >= 0x7f && code <= 0x9f);
}

/** One path segment with no characters a file system refuses, at most `limit` long. */
export function cleanSegment(raw: string, fallback: string, limit = TITLE_LIMIT): string {
  const swapped = Array.from(raw.normalize('NFC'), (char) =>
    AS_SPACE.has(char) ? ' ' : isUnsafe(char) ? '_' : char,
  ).join('');
  const kept = clipAtWord(trimEdges(swapped.split(/\s+/).join(' ')), limit);
  return avoidDeviceName(kept || fallback);
}

/** `{ base, ext }`; `ext` keeps its dot and is empty when there is none to speak of. */
export function divideName(name: string): { base: string; ext: string } {
  const tail = name.slice(Math.max(name.lastIndexOf('.'), 0));
  const hasExt = tail.length === name.length ? false : tail.length - 1 <= LIMITS.extension;
  return hasExt
    ? { base: name.slice(0, name.length - tail.length), ext: tail }
    : { base: name, ext: '' };
}

/** Shortens a file name's stem so the whole name is at most `limit`. */
export function clipFileName(name: string, limit: number): string {
  if (name.length > limit) {
    const { base, ext } = divideName(name);
    const room = Math.max(limit - ext.length, 1);
    return avoidDeviceName((trimEdges(clipGraphemes(base, room)) || '_') + ext);
  }
  return name;
}

/** Cleans each name and numbers repeats (`a.txt`, `a-2.txt`), ignoring case. */
export function distinctNames(names: readonly string[], fallback = 'file'): string[] {
  const taken = new Set<string>();
  const result: string[] = [];
  for (const name of names) {
    const clean = cleanSegment(name, fallback, Infinity);
    const { base, ext } = divideName(clean);
    let counter = 1;
    let pick = clean;
    while (taken.has(pick.toLowerCase())) pick = `${base}-${++counter}${ext}`;
    taken.add(pick.toLowerCase());
    result.push(pick);
  }
  return result;
}

/** Distinct names that all fit in `limit`, leaving room for numbering when needed. */
export function fitNames(names: readonly string[], limit: number): string[] {
  const attempt = (room: number) => distinctNames(names.map((n) => clipFileName(n, room)));
  let result = attempt(limit);
  for (let reserve = 2; reserve < limit && result.some((n) => n.length > limit); reserve *= 2) {
    result = attempt(limit - reserve);
  }
  return result;
}

/** A folder path the user typed, as a list of safe segments. */
export function cleanFolderPath(typed: string): string[] {
  return typed
    .split(/[/\\]+/)
    .map((part) => part.trim())
    .filter((part) => part !== '' && part !== '.' && part !== '..')
    .map((part) => cleanSegment(part, '_', Infinity))
    .filter((part) => part !== '_');
}

/** Joins segments with `/`, refusing any that could escape or split the path. */
export function joinSegments(...segments: string[]): string {
  const bad = segments.find(
    (s) => s === '' || s === '.' || s === '..' || s.includes('/') || s.includes('\\'),
  );
  if (bad !== undefined) throw new Error(`Unsafe path segment: "${bad}"`);
  return segments.join('/');
}
