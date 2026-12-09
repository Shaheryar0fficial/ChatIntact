/**
 * The shape every platform adapter turns its chats into. Saved JSON and the other
 * parts of the extension rely on these field names.
 */
import type { FileSource } from '../../sinks/types';

export const SERVICE_IDS = ['claude', 'gemini', 'grok', 'chatgpt', 'deepseek', 'aistudio'] as const;
export const FILE_NOTES = [
  'extracted-text-only',
  'extracted-text-partial',
  'rebuilt-from-chat',
  'unavailable',
  'recompressed',
  'preview',
] as const;
export const FILE_ORIGINS = [
  'user-upload',
  'model-generated',
  'artifact',
  'image',
  'project-knowledge',
] as const;

/** One of the chat services ChatIntact reads. */
export type ServiceId = (typeof SERVICE_IDS)[number];
/** Why a file is saved differently from how the user sent or got it. */
export type FileNote = (typeof FILE_NOTES)[number];
/** Where a file in a chat came from. */
export type FileOrigin = (typeof FILE_ORIGINS)[number];

/** ISO 8601 text, or null when the service gave no time. */
export type Stamp = string | null;

/** Markers set on a chat by how it was found or what was done with it before. */
type ChatFlags = Partial<
  Record<'foundBySearch' | 'fromTakeout' | 'savedBefore' | 'archived', boolean>
>;

export type ChatHeader = ChatFlags & {
  platform: ServiceId;
  id: string;
  url: string;
  title: string;
  updatedAt: Stamp;
  createdAt: Stamp;
  /** The name of the project the chat belongs to. */
  project?: string;
};

export interface ChatListing {
  reachedKnown?: boolean;
  incomplete?: { stopped?: boolean; loaded: number };
  conversations: ChatHeader[];
}

export interface ChatFile {
  origin: FileOrigin;
  name: string;
  id: string;
  /** null: the file can only be named, not saved. */
  source: FileSource | null;
  size?: number;
  mime?: string;
  unavailableReason?: string;
  note?: FileNote;
}

/** The fields of each kind of content block, keyed by its `type`. */
interface PieceKinds {
  text: { markdown: string };
  thinking: { seconds?: number; markdown: string };
  'tool-call': {
    isError?: boolean;
    output?: string;
    inputLanguage?: string;
    input?: string;
    label?: string;
    name: string;
  };
  'web-search': { results: Array<{ url: string; title: string }>; query: string };
  unreadable: { kind: string };
}

export type Piece = { [K in keyof PieceKinds]: PieceKinds[K] & { type: K } }[keyof PieceKinds];

export interface Turn {
  role: 'assistant' | 'user';
  id: string;
  blocks: Piece[];
  attachments: ChatFile[];
  createdAt: Stamp;
  incomplete?: true;
}

export interface Fork {
  messages: Turn[];
  /** null: the alternative starts at the very top of the chat. */
  forkAfterMessageId: string | null;
}

export type Chat = ChatHeader & {
  branches: Fork[];
  messages: Turn[];
  model?: string;
  incomplete?: true;
  selection?: { total: number };
};

export interface ReadOptions {
  artifactVersions: 'all' | 'latest';
}

/**
 * A copy of `chat` holding only the turns named in `keep` (chat order), with no
 * forks, recording how many turns there were before.
 */
export function pickTurns(chat: Chat, keep: Iterable<string>): Chat {
  const wanted = new Set(keep);
  const total = chat.messages.length;
  const copy: Chat = { ...chat, branches: [], selection: { total } };
  copy.messages = chat.messages.filter((turn) => wanted.has(turn.id));
  return copy;
}
