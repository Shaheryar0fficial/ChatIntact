/** Speaker heading classification, note property assembly, and Markdown-to-prose stripping. */
import { PLATFORM_LABEL, type Platform } from '../platforms/services';
import type { NoteMessage, ParsedNote } from './types';

const SPEAKER_DELIMITER = ' · ';

const SPEAKER_ROLE_MAP: ReadonlyMap<string, NoteMessage['role']> = (() => {
  const table = new Map<string, NoteMessage['role']>([
    ['User', 'user'],
    ['Пользователь', 'user'],
  ]);
  for (const label of Object.values(PLATFORM_LABEL)) {
    table.set(label, 'assistant');
  }
  return table;
})();

const BRANCH_SECTION_HEADINGS = new Set<string>(['Other branches', 'Другие ветки']);

export interface Speaker {
  role: NoteMessage['role'];
  time: string | null;
}

/** Parse a message heading (`Claude · 2026-10-13 14:05`) into speaker role and optional timestamp. */
export function headingRole(heading: string): Speaker | null {
  const firstBreak = heading.indexOf(SPEAKER_DELIMITER);
  const label = (firstBreak < 0 ? heading : heading.slice(0, firstBreak)).trim();
  const role = SPEAKER_ROLE_MAP.get(label);
  if (role === undefined) return null;

  if (firstBreak < 0) return { role, time: null };

  const afterFirst = firstBreak + SPEAKER_DELIMITER.length;
  const secondBreak = heading.indexOf(SPEAKER_DELIMITER, afterFirst);
  const rawTime = (
    secondBreak < 0 ? heading.slice(afterFirst) : heading.slice(afterFirst, secondBreak)
  ).trim();
  return { role, time: rawTime.length > 0 ? rawTime : null };
}

/** Check whether a heading marks the trailing alternative-branches section. */
export function isSectionTitle(heading: string): boolean {
  return BRANCH_SECTION_HEADINGS.has(heading.trim());
}

/** Resolve a platform identifier from a property value, keeping `in`-operator semantics. */
export function platformOf(raw: string | null | undefined): Platform | null {
  if (raw === null || raw === undefined) return null;
  const normalized = raw.trim().toLowerCase();
  if (!(normalized in PLATFORM_LABEL)) return null;
  return normalized as Platform;
}

/** Assemble a ParsedNote from extracted properties and messages, or null if platform is unknown. */
export function noteFrom(
  fields: ReadonlyMap<string, string>,
  messages: NoteMessage[],
): ParsedNote | null {
  const resolvedPlatform = platformOf(fields.get('platform'));
  if (resolvedPlatform === null) return null;
  const readField = (key: string): string | null => fields.get(key) ?? null;
  return {
    title: fields.get('title') ?? '',
    platform: resolvedPlatform,
    url: readField('url'),
    project: readField('project'),
    created: readField('created'),
    updated: readField('updated'),
    messages,
  };
}

const PROSE_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^> \[![\w-]+\][-+]? ?/gm, ''],
  [/^>\s?/gm, ''],
  [/```\w*\n?/g, ''],
  [/!?\[([^\]]*)\]\(([^)]*)\)/g, '$1'],
  [/\*\*|__|~~|`/g, ''],
  [/^#{1,6}\s+/gm, ''],
  [/[ \t]+/g, ' '],
  [/\n{3,}/g, '\n\n'],
];

/** Strip Markdown formatting constructs and collapse spacing into plain searchable prose. */
export function plainText(markdown: string): string {
  let output = markdown;
  for (const [pattern, replacement] of PROSE_RULES) {
    output = output.replace(pattern, replacement);
  }
  return output.trim();
}
