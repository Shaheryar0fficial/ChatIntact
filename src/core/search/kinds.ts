/** Path classification helpers for saved chat notes and attachment files. */
import type { NoteFormat } from './types';

export type AttachmentMedia = 'text' | 'office';

const NON_NOTE_PARENTS = new Set<string>(['files', 'knowledge', 'sources', '_reports']);
const ATTACHMENT_PARENTS = new Set<string>(['files', 'knowledge']);

const EXTENSION_MEDIA: ReadonlyMap<string, AttachmentMedia> = new Map<string, AttachmentMedia>([
  ...[
    'txt',
    'md',
    'markdown',
    'csv',
    'tsv',
    'json',
    'jsonl',
    'xml',
    'html',
    'htm',
    'svg',
    'yaml',
    'yml',
    'toml',
    'ini',
    'log',
    'tex',
    'rtf',
    'sql',
    'css',
    'scss',
    'py',
    'js',
    'mjs',
    'ts',
    'tsx',
    'jsx',
    'java',
    'kt',
    'swift',
    'go',
    'rs',
    'rb',
    'php',
    'c',
    'h',
    'cpp',
    'hpp',
    'cs',
    'sh',
    'ps1',
    'r',
    'lua',
    'dart',
    'scala',
    'vue',
  ].map((ext) => [ext, 'text'] as const),
  ['docx', 'office'],
  ['xlsx', 'office'],
  ['pptx', 'office'],
]);

const TRAILING_EXT = /^[\s\S]+\.([^.]*)$/;

/** Map a filename's final dot-separated suffix (or the whole string if dotless) to a note format. */
export function noteFormatOf(name: string): NoteFormat | null {
  const pieces = name.split('.');
  const suffix = (pieces[pieces.length - 1] ?? '').toLowerCase();
  switch (suffix) {
    case 'md':
      return 'markdown';
    case 'json':
      return 'json';
    case 'html':
      return 'html';
    case 'docx':
      return 'docx';
    default:
      return null;
  }
}

/** Return true if a relative archive path can contain a saved chat note. */
export function mayBeNote(path: string): boolean {
  const segments = path.split('/');
  const lastIndex = segments.length - 1;
  for (let i = 0; i <= lastIndex; i += 1) {
    const seg = segments[i]!;
    if (seg.charCodeAt(0) === 46) return false;
    if (i < lastIndex && NON_NOTE_PARENTS.has(seg)) return false;
  }
  return noteFormatOf(path) !== null;
}

/** Extract the lowercased extension after the last dot, or empty if dotless or dot is at index 0. */
export function extensionOf(name: string): string {
  const matched = TRAILING_EXT.exec(name);
  return matched ? matched[1]!.toLowerCase() : '';
}

/** Classify a lowercased extension as plain-text, Office document, or unsupported. */
export function classifyAttachmentExt(ext: string): AttachmentMedia | null {
  return EXTENSION_MEDIA.get(ext) ?? null;
}

/** Return the owning chat folder prefix for an attachment path, or null if it is not a supported attachment. */
export function attachmentOwner(path: string): string | null {
  const segments = path.split('/');
  const depth = segments.length;
  if (depth < 2) return null;

  const container = segments[depth - 2]!;
  if (!ATTACHMENT_PARENTS.has(container)) return null;
  if (classifyAttachmentExt(extensionOf(path)) === null) return null;

  if (depth === 2) return '';
  return `${segments.slice(0, depth - 2).join('/')}/`;
}

/** Decide whether the archive scanner needs to inspect this path. */
export function isWanted(path: string): boolean {
  return mayBeNote(path) || attachmentOwner(path) !== null;
}
