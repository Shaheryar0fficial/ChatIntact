/** Doorway to the rewritten core (src/core); removed in phase 9. */
export type { NoteFormat, Settings } from '../core/settings/preferences';
export {
  NOTE_EXTENSION,
  DEFAULT_SETTINGS,
  exportsAsZip,
  normalizeSettings,
  loadSettings,
  saveSettings,
  obsidianMode,
  effectiveSettings,
  exportRootFolder,
} from '../core/settings/preferences';
