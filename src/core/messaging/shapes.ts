/** Result and progress shapes that travel between the parts of the extension. */
import type { Message } from '../../model/conversation';
import type { ErrorCode } from '../../shared/errors';
import type { Platform } from '../../shared/platform';
import type { FileFailure, SavedLocation } from '../results/kinds';

export type { FileFailure, SavedLocation };

/** At most this many failed files are listed in one result. */
export const MAX_LISTED_FAILURES = 50;

/** What the offscreen document says after writing or removing one file. */
export type WriteReply =
  | { ok: true; size?: number; readable?: string; bytes?: number; sameAs?: string }
  | { ok: false; reason: string };

export interface Failed {
  ok: false;
  code: ErrorCode;
  message: string;
}

export type ExportResult =
  | {
      ok: true;
      title: string;
      messageCount: number;
      attachmentCount: number;
      failedAttachmentCount: number;
      failures?: FileFailure[];
      location: SavedLocation;
    }
  | Failed;

export type CopyResult =
  { ok: true; title: string; messageCount: number; markdown: string } | Failed;

export interface OutlineMessage {
  id: string;
  role: Message['role'];
  createdAt: Message['createdAt'];
  preview: string;
  files: string[];
}

/** A chat as the message picker shows it. */
export interface ChatOutline {
  title: string;
  platform: Platform;
  messages: OutlineMessage[];
}

/** What the in-page panel should show. */
export type PanelView =
  | { state: 'running'; copying?: boolean; files?: { done: number; total: number } }
  | { state: 'result'; result: ExportResult }
  | { state: 'copied'; messageCount: number };

/** One chat or project the user picked for a bulk export. */
export interface JobStartItem {
  kind?: 'conversation' | 'project';
  id: string;
  title: string;
  updatedAt: string | null;
  withChats?: boolean;
}
