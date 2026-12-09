/** Directory traversal, zip unpacking, key formatting, and incremental archive indexing. */
import { unzipSync } from 'fflate';
import { fileText } from './attachments';
import {
  SearchIndexDb,
  type SourceStampRecord,
  type StoredFileRecord,
  type StoredNoteRecord,
} from './db';
import { attachmentOwner, isWanted, mayBeNote } from './kinds';
import { parseNote } from './parsers';
import type { AttachmentText, IndexedNote, ScanProgress } from './types';

const IGNORED_FOLDERS = new Set<string>(['_reports', 'node_modules']);
const ARCHIVE_SEP = '::';

export type { StoredFileRecord, StoredNoteRecord } from './db';

export interface FileAttachmentRecord {
  key: string;
  owner: string;
  name: string;
  text: string;
  source?: string;
}

interface DiscoveredSource {
  path: string;
  handle: FileSystemFileHandle;
}

interface SourcePayload {
  notes: StoredNoteRecord[];
  files: StoredFileRecord[];
}

type ValuesIterableDirectory = FileSystemDirectoryHandle & {
  values(): AsyncIterableIterator<FileSystemDirectoryHandle | FileSystemFileHandle>;
};

/** Compute the folder prefix for a note key, respecting `archive.zip::inner/path` boundaries. */
export function noteFolder(key: string): string {
  const sepIndex = key.lastIndexOf(ARCHIVE_SEP);
  const archivePrefix = sepIndex >= 0 ? key.slice(0, sepIndex + ARCHIVE_SEP.length) : '';
  const innerPath = key.slice(archivePrefix.length);
  const slashIndex = innerPath.lastIndexOf('/');
  return slashIndex >= 0 ? archivePrefix + innerPath.slice(0, slashIndex + 1) : archivePrefix;
}

/** Format an archive key for display by turning the first `::` into ` › `. */
export function displayPath(key: string): string {
  const sepIndex = key.indexOf(ARCHIVE_SEP);
  if (sepIndex < 0) return key;
  return `${key.slice(0, sepIndex)} › ${key.slice(sepIndex + ARCHIVE_SEP.length)}`;
}

/** Combine indexed note records with attachment texts grouped by their owning folder prefix. */
export function withFiles<T extends Omit<IndexedNote, 'files'>>(
  notes: readonly T[],
  files: readonly FileAttachmentRecord[],
): (T & { files: AttachmentText[] })[] {
  const buckets = new Map<string, AttachmentText[]>();
  for (const item of files) {
    const entry: AttachmentText = { key: item.key, name: item.name, text: item.text };
    const existing = buckets.get(item.owner);
    if (existing !== undefined) {
      existing.push(entry);
    } else {
      buckets.set(item.owner, [entry]);
    }
  }

  return notes.map((note) => {
    const attached = buckets.get(noteFolder(note.key));
    return { ...note, files: attached ?? [] };
  });
}

async function* walkArchiveEntries(
  dir: FileSystemDirectoryHandle,
  parentPrefix: string,
): AsyncGenerator<DiscoveredSource> {
  const iterable = dir as ValuesIterableDirectory;
  for await (const handle of iterable.values()) {
    const entryName = handle.name;
    if (entryName.charCodeAt(0) === 46) continue;

    const fullPath = parentPrefix.length > 0 ? `${parentPrefix}/${entryName}` : entryName;
    if (handle.kind === 'directory') {
      if (!IGNORED_FOLDERS.has(entryName)) {
        yield* walkArchiveEntries(handle, fullPath);
      }
      continue;
    }

    if (fullPath.toLowerCase().endsWith('.zip') || isWanted(fullPath)) {
      yield { path: fullPath, handle };
    }
  }
}

function leafNameOf(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] ?? path;
}

function unpackEntries(
  sourcePath: string,
  entries: ReadonlyArray<readonly [string, Uint8Array]>,
  keyPrefix: string,
): SourcePayload {
  const notes: StoredNoteRecord[] = [];
  const files: StoredFileRecord[] = [];

  for (const [entryName, bytes] of entries) {
    if (mayBeNote(entryName)) {
      const parsed = parseNote(entryName, bytes);
      if (parsed !== null) {
        notes.push({
          key: keyPrefix + entryName,
          source: sourcePath,
          title: parsed.title,
          platform: parsed.platform,
          url: parsed.url,
          project: parsed.project,
          created: parsed.created,
          updated: parsed.updated,
          messages: parsed.messages,
        });
      }
      continue;
    }

    const ownerPrefix = attachmentOwner(entryName);
    if (ownerPrefix === null) continue;

    const extracted = fileText(entryName, bytes);
    if (extracted === null) continue;

    files.push({
      key: keyPrefix + entryName,
      owner: keyPrefix + ownerPrefix,
      name: leafNameOf(entryName),
      text: extracted,
      source: sourcePath,
    });
  }

  return { notes, files };
}

async function loadSourcePayload(sourcePath: string, file: File): Promise<SourcePayload> {
  const rawBytes = new Uint8Array(await file.arrayBuffer());
  if (!sourcePath.toLowerCase().endsWith('.zip')) {
    return unpackEntries(sourcePath, [[sourcePath, rawBytes]], '');
  }

  let archiveMap: Record<string, Uint8Array>;
  try {
    archiveMap = unzipSync(rawBytes, { filter: (member) => isWanted(member.name) });
  } catch {
    return { notes: [], files: [] };
  }

  return unpackEntries(sourcePath, Object.entries(archiveMap), `${sourcePath}${ARCHIVE_SEP}`);
}

/** Incrementally scan a picked folder (including `.zip` exports), update IndexedDB, and return all indexed notes. */
export async function scanArchive(
  root: FileSystemDirectoryHandle,
  onProgress: (progress: ScanProgress) => void = () => {},
): Promise<IndexedNote[]> {
  return SearchIndexDb.run(async (db) => {
    const discovered: DiscoveredSource[] = [];
    for await (const item of walkArchiveEntries(root, '')) {
      discovered.push(item);
    }

    const { sources: storedSources, noteCount: initialNotes } = await db.readSourcesAndNoteCount();
    const cachedBySource = new Map<string, SourceStampRecord>(
      storedSources.map((rec) => [rec.source, rec]),
    );

    let noteTotal = initialNotes;
    const fileTotal = discovered.length;
    onProgress({ total: fileTotal, done: 0, notes: noteTotal });

    const visited = new Set<string>();
    let completed = 0;

    for (const item of discovered) {
      visited.add(item.path);
      const diskFile = await item.handle.getFile();
      const currentStamp = `${diskFile.size}:${diskFile.lastModified}`;
      const prior = cachedBySource.get(item.path);

      if (prior === undefined || prior.stamp !== currentStamp) {
        const payload = await loadSourcePayload(item.path, diskFile);
        const nextSource: SourceStampRecord = {
          source: item.path,
          stamp: currentStamp,
          keys: payload.notes.map((n) => n.key),
          files: payload.files.map((f) => f.key),
        };
        await db.replaceSource({
          previous: prior,
          nextSource,
          notes: payload.notes,
          files: payload.files,
        });
        noteTotal += payload.notes.length - (prior !== undefined ? prior.keys.length : 0);
      }

      completed += 1;
      onProgress({ total: fileTotal, done: completed, notes: noteTotal });
    }

    const stale = storedSources.filter((rec) => !visited.has(rec.source));
    await db.pruneSources(stale);

    const { notes: allNotes, files: allFiles } = await db.readAllNotesAndFiles();
    return withFiles(allNotes, allFiles);
  });
}

/** Wipe all cached notes, files, and source stamps from IndexedDB. */
export async function clearIndex(): Promise<void> {
  await SearchIndexDb.run((db) => db.wipeAll());
}

/** Read raw bytes for a note key from disk or from a member inside a `.zip` archive. */
export async function readNote(root: FileSystemDirectoryHandle, key: string): Promise<Uint8Array> {
  const split = key.split(ARCHIVE_SEP);
  const diskPath = split[0] ?? '';
  const memberName = split[1];

  const segments = diskPath.split('/');
  const leafName = segments.pop() ?? '';
  let folder = root;
  for (const segment of segments) {
    folder = await folder.getDirectoryHandle(segment);
  }
  const fileHandle = await folder.getFileHandle(leafName);
  const rawBytes = new Uint8Array(await (await fileHandle.getFile()).arrayBuffer());

  if (!memberName) return rawBytes;

  const extracted = unzipSync(rawBytes, { filter: (member) => member.name === memberName });
  const content = extracted[memberName];
  if (content === undefined) {
    throw new Error(`${memberName} is not in ${diskPath}`);
  }
  return content;
}
