/** Streaming readers for Takeout zips, lone JSONs, and unpacked folders. */
import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate';
import type { TakeoutSource } from './types';

export type EntryFilter = (name: string) => boolean;
export type EntryConsumer = (name: string, bytes: Uint8Array) => Promise<void> | void;

const SLICE_BYTES = 512 * 1024;
const ZIP_MAGIC_0 = 0x50;
const ZIP_MAGIC_1 = 0x4b;

const underGemini = (path: string): boolean => path.toLowerCase().includes('gemini');

/** True when a Takeout path points to a Gemini JSON activity file. */
export function isGeminiActivity(path: string): boolean {
  return underGemini(path) && path.toLowerCase().endsWith('.json');
}

/** Trailing path segment after the final `/`. */
export function baseName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx < 0 ? path : path.slice(idx + 1);
}

function joinChunks(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  if (chunks.length === 1) return chunks[0]!;
  const out = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of chunks) {
    out.set(part, cursor);
    cursor += part.byteLength;
  }
  return out;
}

/**
 * Unpack selected entries from a `.zip` file one chunk at a time so multi-GB
 * Takeout archives never sit in memory whole.
 */
export async function readZip(
  file: File,
  want: EntryFilter,
  onEntry: EntryConsumer,
): Promise<void> {
  let failure: unknown = null;
  let hasFailure = false;
  const pending: Promise<void>[] = [];

  const recordFailure = (err: unknown): void => {
    if (!hasFailure) {
      hasFailure = true;
      failure = err;
    }
  };

  const extractor = new Unzip((entry) => {
    if (hasFailure || !want(entry.name)) return;
    const chunks: Uint8Array[] = [];
    let byteCount = 0;
    entry.ondata = (err, data, isFinal) => {
      if (hasFailure) return;
      if (err) {
        recordFailure(err);
        return;
      }
      if (data.byteLength > 0) {
        chunks.push(data);
        byteCount += data.byteLength;
      }
      if (isFinal) {
        const payload = joinChunks(chunks, byteCount);
        const entryName = entry.name;
        try {
          const task = Promise.resolve(onEntry(entryName, payload));
          task.catch(() => {});
          pending.push(task);
        } catch (err2) {
          recordFailure(err2);
        }
      }
    };
    try {
      entry.start();
    } catch (err) {
      recordFailure(err);
    }
  });

  extractor.register(UnzipPassThrough);
  extractor.register(UnzipInflate);

  const flushPending = async (): Promise<void> => {
    if (pending.length === 0) return;
    const batch = pending.splice(0, pending.length);
    const settled = await Promise.allSettled(batch);
    for (const outcome of settled) {
      if (outcome.status === 'rejected') recordFailure(outcome.reason);
    }
  };

  for (let pos = 0; pos < file.size; pos += SLICE_BYTES) {
    const slice = new Uint8Array(await file.slice(pos, pos + SLICE_BYTES).arrayBuffer());
    const atEnd = pos + SLICE_BYTES >= file.size;
    try {
      extractor.push(slice, atEnd);
    } catch (err) {
      recordFailure(err);
    }
    await flushPending();
    if (hasFailure) throw failure;
  }

  if (file.size === 0) {
    try {
      extractor.push(new Uint8Array(0), true);
    } catch (err) {
      recordFailure(err);
    }
    await flushPending();
    if (hasFailure) throw failure;
  }
}

type DirChild = FileSystemFileHandle | FileSystemDirectoryHandle;

type IterableDir = FileSystemDirectoryHandle & {
  values?: () => AsyncIterable<DirChild>;
  entries?: () => AsyncIterable<[string, DirChild]>;
};

async function* entriesAsValues(
  entries?: AsyncIterable<[string, DirChild]>,
): AsyncGenerator<DirChild> {
  if (!entries) return;
  for await (const [, child] of entries) yield child;
}

/** Return an async iterable over a directory handle's direct children via `.values()` (or `.entries()`). */
export function dirChildren(dir: FileSystemDirectoryHandle): AsyncIterable<DirChild> {
  const iterable = dir as IterableDir;
  if (typeof iterable.values === 'function') return iterable.values();
  if (typeof iterable.entries === 'function') return entriesAsValues(iterable.entries());
  return entriesAsValues();
}

async function walkFolder(
  dir: FileSystemDirectoryHandle,
  prefix: string,
  want: EntryFilter,
  onEntry: EntryConsumer,
): Promise<void> {
  for await (const handle of dirChildren(dir)) {
    const { name } = handle;
    if (name.startsWith('.')) continue;
    const path = `${prefix}/${name}`;
    if (handle.kind === 'directory') {
      await walkFolder(handle, path, want, onEntry);
    } else if (want(path)) {
      const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
      await onEntry(path, bytes);
    }
  }
}

async function isZipHeader(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  return head.byteLength >= 2 && head[0] === ZIP_MAGIC_0 && head[1] === ZIP_MAGIC_1;
}

/** Visit matching entries from either picked files (zips / raw files) or an unpacked folder. */
export async function readTakeoutEntries(
  source: TakeoutSource,
  want: EntryFilter,
  onEntry: EntryConsumer,
): Promise<void> {
  if (source.kind === 'folder') {
    await walkFolder(source.handle, source.handle.name, want, onEntry);
    return;
  }
  for (const file of source.files) {
    if (await isZipHeader(file)) {
      await readZip(file, want, onEntry);
    } else if (want(`Gemini/${file.name}`)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await onEntry(file.name, bytes);
    }
  }
}

/** Parse every Gemini activity JSON found in the Takeout source. */
export async function readActivity(source: TakeoutSource): Promise<unknown[]> {
  const decoder = new TextDecoder();
  const parsed: unknown[] = [];
  await readTakeoutEntries(source, isGeminiActivity, (_path, bytes) => {
    try {
      parsed.push(JSON.parse(decoder.decode(bytes)) as unknown);
    } catch {
      // Unparseable JSON files are skipped per spec.
    }
  });
  return parsed;
}

/** Stream non-activity files stored alongside Gemini activity data. */
export async function readTakeoutFiles(
  source: TakeoutSource,
  want: EntryFilter,
  onFile: EntryConsumer,
): Promise<void> {
  await readTakeoutEntries(
    source,
    (path) => underGemini(path) && !isGeminiActivity(path) && want(baseName(path)),
    (path, bytes) => onFile(baseName(path), bytes),
  );
}
