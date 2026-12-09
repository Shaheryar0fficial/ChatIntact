/** What the service worker may ask of the offscreen document, and two helpers for the replies. */
import type { WriteReply } from '../messaging/shapes';
import type { FileSource, SendableSource } from './file-source';
import { FileWriteError } from './blob-fetch';

/** The calls the worker has for the offscreen document (implemented by its client). */
export interface OffscreenFiles {
  prepareFolder(
    folderPath: string,
    overwrite: boolean,
  ): Promise<{ folder: string; folderPath: string }>;
  writeToFolder(path: string, source: SendableSource): Promise<WriteReply>;
  removeFromFolder(path: string): Promise<WriteReply>;
  readFromFolder(path: string): Promise<string | null>;
  openZip(): Promise<string>;
  addToZip(id: string, path: string, source: SendableSource): Promise<WriteReply>;
  closeZipToUrl(id: string): Promise<string>;
  closeZipToFolder(
    id: string,
    path: string,
    overwrite: boolean,
  ): Promise<{ folder: string; path: string }>;
  discardZip(id: string): Promise<void>;
  revokeBlobUrl(url: string): Promise<void>;
}

/** What the offscreen document told about a file it saved. */
export interface SavedFileInfo {
  /** Path of a readable copy written next to the file. */
  readable?: string;
  /** Size of the file in bytes. */
  bytes?: number;
  /** The same file was already saved under this path, so it was not saved again. */
  sameAs?: string;
}

/** A Blob cannot cross extension messaging, so it never goes to the offscreen document. */
export function transferable(source: FileSource): SendableSource {
  if (source.kind === 'blob') throw new Error('A Blob cannot be sent to the offscreen document');
  return source;
}

/** Fails when the offscreen document could not write the file. */
export function check(reply: WriteReply): void {
  if (!reply.ok) throw new FileWriteError(reply.reason);
}

/** The details of a successful reply, or null when it gave none. */
export function infoOf(reply: WriteReply): SavedFileInfo | null {
  if (!reply.ok) return null;
  const info: SavedFileInfo = {};
  if (reply.readable) info.readable = reply.readable;
  if (reply.bytes !== undefined) info.bytes = reply.bytes;
  if (reply.sameAs) info.sameAs = reply.sameAs;
  return Object.keys(info).length ? info : null;
}

/** Keeps what the offscreen document said about each path it wrote. */
export class SavedFiles {
  private readonly byPath = new Map<string, SavedFileInfo>();

  /** Checks the reply and, when it carries details, stores them under `path`. */
  record(path: string, reply: WriteReply): void {
    check(reply);
    const info = infoOf(reply);
    if (info) this.byPath.set(path, info);
  }

  get(path: string): SavedFileInfo | undefined {
    return this.byPath.get(path);
  }
}
