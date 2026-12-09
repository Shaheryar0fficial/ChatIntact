import type { SavedLocation } from '../results/kinds';
import { t } from './translate';

/** Interface text for each kind of place; the last item names what fills the sentence, if anything. */
const SENTENCE = {
  downloads: ['savedToDownloads'],
  folder: ['savedToFolder', 'folder'],
  archive: ['savedToArchive', 'archive'],
  absolute: ['savedTo'],
  obsidian: ['savedToObsidian'],
} as const;

/** A short sentence telling the user where their save went. */
export function locationLabel(where: SavedLocation): string {
  const [key, slot] = SENTENCE[where.kind] as readonly [string, string?];
  if (slot === undefined) return t(key);
  return t(key, (where as unknown as Record<string, string>)[slot]);
}
