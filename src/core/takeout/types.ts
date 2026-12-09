/** Shapes shared by the parts of the Takeout import. */

/** One prompt read from an activity file. */
export interface TakeoutPrompt {
  chatId: string;
  time: string;
  text: string;
  answer: string;
  files: string[];
}

/** Where a Takeout export comes from: files the user picked, or an unpacked folder. */
export type TakeoutSource =
  { kind: 'files'; files: File[] } | { kind: 'folder'; handle: FileSystemDirectoryHandle };

/** The note formats a saved chat can have (the same four as the settings). */
export type SavedNoteFormat = 'markdown' | 'json' | 'html' | 'docx';

/** One saved chat found in the user's archive folder. */
export interface SavedChat {
  id: string;
  title: string;
  /** The folder's path below the archive root, ending in `/` (empty for the root). */
  path: string;
  dir: FileSystemDirectoryHandle;
  notes: { name: string; format: SavedNoteFormat }[];
  /** `YYYY-MM-DD HH:MM` of each message the user sent. */
  userMinutes: Set<string>;
  /** Minutes east of UTC at which the note was written, when it says. */
  offset?: number;
  files: string[];
}

/** A prompt with, for each of its files, where the chat keeps it. */
export interface PlannedPrompt extends TakeoutPrompt {
  links: { takeoutName: string; path: string | null }[];
}

export interface CopiedFile {
  time: string;
  takeoutName: string;
  path: string;
}

export interface ChatCompletion {
  chat: SavedChat;
  prompts: PlannedPrompt[];
  files: CopiedFile[];
}

export interface CompletionResult {
  chats: ChatCompletion[];
  prompts: number;
  unmatched: number;
}

export interface CompletionProgress {
  phase: 'activity' | 'archive' | 'files' | 'writing';
  done: number;
  total?: number;
}

/** What the page says in the section it adds to a note. */
export interface SectionLabels {
  heading: string;
  intro: (date: string) => string;
  files: string;
  user: string;
  assistant: string;
  attachments: string;
  notInTakeout: string;
}

export interface ReportLabels {
  title: string;
  summary: (date: string, chats: number, files: number, prompts: number) => string;
  chat: (files: number, prompts: number) => string;
  filesOnly: string;
}
