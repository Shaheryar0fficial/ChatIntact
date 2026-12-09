/**
 * Where a save ended up, and which files could not be written. Shared by the
 * messaging contract, the bulk-export job record and the wording helpers.
 */

/** A file that could not be saved, with the reason in plain words. */
export interface FileFailure {
  name: string;
  reason: string;
}

/** The place a chat (or a whole run) was written to, told apart by `kind`. */
export type SavedLocation =
  | { kind: 'downloads'; path: string }
  /** `obsidian` is an obsidian:// link to the note, when it went into a vault. */
  | { kind: 'folder'; folder: string; path: string; obsidian?: string }
  | { kind: 'absolute'; path: string }
  | { kind: 'obsidian'; path: string }
  | { kind: 'archive'; archive: string; path: string };
