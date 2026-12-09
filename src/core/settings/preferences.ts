/**
 * The user's preferences, as kept in chrome.storage.local under `settings`.
 * Field order matters: the record is stored in exactly this order.
 */

export type NoteFormat = 'markdown' | 'html' | 'json' | 'docx';

export const NOTE_FORMATS: readonly NoteFormat[] = ['markdown', 'html', 'json', 'docx'];

/** File extension (without the dot) for each note format. */
export const NOTE_EXTENSION = Object.fromEntries(
  NOTE_FORMATS.map((format) => [format, format === 'markdown' ? 'md' : format]),
) as Record<NoteFormat, string>;

export interface Settings {
  destination: 'downloads' | 'folder' | 'obsidian';
  rootFolder: string;
  obsidian: boolean;
  obsidianFolder: string;
  obsidianUrl: string;
  obsidianKey: string;
  obsidianAttachments: string;
  obsidianMarkdownLinks: boolean;
  includePlatformInFolderName: boolean;
  noteFormat: NoteFormat;
  saveAttachments: boolean;
  saveThinking: boolean;
  saveToolCalls: boolean;
  toolCallDetail: 'compact' | 'full';
  claudeBranches: 'active' | 'all';
  artifactVersions: 'latest' | 'all';
  onFolderExists: 'copy' | 'overwrite';
  skipUnchanged: boolean;
  delayBetweenChatsMs: number;
  writeReport: 'never' | 'on-errors' | 'always';
  showNotifications: boolean;
  showPageButton: boolean;
  writeHandoff: boolean;
}

/** One row per setting: its name, its default and, for word-valued ones, the allowed words. */
type Row = readonly [name: keyof Settings, standard: string | number | boolean, words?: string[]];

const ROWS: readonly Row[] = [
  ['destination', 'downloads', ['downloads', 'folder', 'obsidian']],
  ['rootFolder', 'AI Chats'],
  ['obsidian', false],
  ['obsidianFolder', 'AI Chats'],
  ['obsidianUrl', 'https://127.0.0.1:27124'],
  ['obsidianKey', ''],
  ['obsidianAttachments', ''],
  ['obsidianMarkdownLinks', false],
  ['includePlatformInFolderName', true],
  ['noteFormat', 'markdown', [...NOTE_FORMATS]],
  ['saveAttachments', true],
  ['saveThinking', true],
  ['saveToolCalls', true],
  ['toolCallDetail', 'compact', ['compact', 'full']],
  ['claudeBranches', 'active', ['active', 'all']],
  ['artifactVersions', 'latest', ['latest', 'all']],
  ['onFolderExists', 'copy', ['copy', 'overwrite']],
  ['skipUnchanged', false],
  ['delayBetweenChatsMs', 800],
  ['writeReport', 'on-errors', ['never', 'on-errors', 'always']],
  ['showNotifications', true],
  ['showPageButton', true],
  ['writeHandoff', true],
];

export const DEFAULT_SETTINGS = Object.fromEntries(
  ROWS.map(([name, standard]) => [name, standard]),
) as unknown as Settings;

/** Whether `value` may be stored in a setting whose row is `row`. */
function fits([, standard, words]: Row, value: unknown): boolean {
  if (typeof value !== typeof standard) return false;
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0;
  return !words || words.includes(value as string);
}

/**
 * Settings rebuilt from whatever was stored: every known field, in the standard
 * order, holding the stored value when it is valid and the default otherwise.
 */
export function normalizeSettings(stored: unknown): Settings {
  const given = (stored ?? {}) as Record<string, unknown>;
  const entries = ROWS.map((row) => {
    const value = typeof given === 'object' ? given[row[0]] : undefined;
    return [row[0], fits(row, value) ? value : row[1]];
  });
  return Object.fromEntries(entries) as Settings;
}

const STORAGE_KEY = 'settings';

export async function loadSettings(): Promise<Settings> {
  const { [STORAGE_KEY]: kept } = await chrome.storage.local.get(STORAGE_KEY);
  return normalizeSettings(kept);
}

/** Applies `patch` on top of the stored settings, stores the result and returns it. */
export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const merged = normalizeSettings({ ...(await loadSettings()), ...patch });
  await chrome.storage.local.set({ [STORAGE_KEY]: merged });
  return merged;
}

/** Whether a save is packed into one zip download rather than loose files. */
export function exportsAsZip(
  settings: Pick<Settings, 'destination' | 'saveAttachments'>,
  run: { bulk: boolean; hasFiles: boolean },
): boolean {
  if (settings.destination !== 'downloads') return false;
  return run.bulk || (settings.saveAttachments && run.hasFiles);
}

/** Whether notes go to an Obsidian vault (directly, or through a chosen vault folder). */
export function obsidianMode(settings: Settings): boolean {
  if (settings.destination === 'obsidian') return true;
  // Stored records are checked before they get here, so `obsidian` is a boolean
  // in practice; the raw flag is passed through when it is not.
  return settings.obsidian && settings.destination === 'folder';
}

/** Settings with Obsidian's needs applied: Markdown notes that replace older copies. */
export function effectiveSettings(settings: Settings): Settings {
  if (!obsidianMode(settings)) return settings;
  return { ...settings, noteFormat: 'markdown', onFolderExists: 'overwrite' };
}

/** The folder inside Downloads that saves go to; other destinations have none. */
export function exportRootFolder(settings: Settings): string {
  return settings.destination === 'downloads' ? settings.rootFolder : '';
}
