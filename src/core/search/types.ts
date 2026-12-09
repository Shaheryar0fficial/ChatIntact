/** The shapes the archive search passes around. */
import type { Platform } from '../platforms/services';

export type NoteFormat = 'markdown' | 'json' | 'html' | 'docx';

export interface NoteMessage {
  role: 'user' | 'assistant';
  time: string | null;
  text: string;
}

/** What reading one saved note gives. */
export interface ParsedNote {
  title: string;
  platform: Platform | null;
  url: string | null;
  project: string | null;
  created: string | null;
  updated: string | null;
  messages: NoteMessage[];
}

/** The text of a file that belongs to a chat. */
export interface AttachmentText {
  key: string;
  name: string;
  text: string;
}

/** A note as the search sees it: the note plus the texts of its chat's files. */
export interface IndexedNote extends Pick<
  ParsedNote,
  'title' | 'platform' | 'url' | 'project' | 'created' | 'messages'
> {
  key: string;
  files: AttachmentText[];
}

export interface Term {
  text: string;
  stems: string[];
}

export interface SearchFilters {
  platform?: Platform | null;
  role?: 'user' | 'assistant' | null;
  project?: string;
  /** `YYYY-MM-DD`, first day to include. */
  from?: string;
  /** `YYYY-MM-DD`, last day to include. */
  to?: string;
  /** More words (`-word` excludes) the chat must also hold. */
  within?: string;
  where?: 'messages' | 'files' | null;
  sort?: 'newest' | 'oldest' | 'matches';
  /** false: match the words exactly, with no word forms. */
  forms?: boolean;
  languages?: string[];
}

export interface SnippetPiece {
  text: string;
  match: boolean;
}

export interface SearchHit {
  note: IndexedNote;
  message: number | null;
  file: number | null;
  snippet: SnippetPiece[];
}

export interface SearchCounts {
  platforms: Record<string, number>;
  roles: { all: number; user: number; assistant: number };
  where: { all: number; messages: number; files: number };
}

export interface ScanProgress {
  total: number;
  done: number;
  notes: number;
}
