/** Scanning a user's saved chat archive and matching/copying Takeout files into chat folders. */
import { parseNote } from '../../search/archive';
import { noteFormatOf } from '../../search/notes';
import { noteMinute, offsetOf } from './clock';
import { dirChildren } from './intake';
import { chatIdOf, isImageFile, linkedFiles } from './markers';
import { imageSize, type PictureSize } from './picture-size';
import type { SavedChat } from './types';

const SKIP_SUBDIRS = new Set(['files', '_reports']);

const isSectionNote = (format: SavedChat['notes'][number]['format']): boolean =>
  format === 'markdown' || format === 'html';

async function listSubfolderFiles(dir: FileSystemDirectoryHandle): Promise<string[]> {
  let filesDir: FileSystemDirectoryHandle;
  try {
    filesDir = await dir.getDirectoryHandle('files');
  } catch {
    return [];
  }
  const found: string[] = [];
  for await (const entry of dirChildren(filesDir)) {
    if (entry.kind === 'file') found.push(`files/${entry.name}`);
  }
  return found;
}

/** Walk an archive root and collect every saved Gemini chat folder. */
export async function readArchive(
  root: FileSystemDirectoryHandle,
  onNote?: (chatsFound: number) => void,
  timeZone?: string,
): Promise<SavedChat[]> {
  const decoder = new TextDecoder();
  const collected: SavedChat[] = [];

  async function scanDir(dir: FileSystemDirectoryHandle, path: string): Promise<void> {
    const childDirs: { name: string; handle: FileSystemDirectoryHandle }[] = [];
    let chat: SavedChat | null = null;
    const discoveredFiles: string[] = [];

    for await (const entry of dirChildren(dir)) {
      const { name } = entry;
      if (name.startsWith('.')) continue;

      if (entry.kind === 'directory') {
        if (!SKIP_SUBDIRS.has(name)) childDirs.push({ name, handle: entry });
        continue;
      }

      const format = noteFormatOf(name);
      if (!format) continue;

      const bytes = new Uint8Array(await (await entry.getFile()).arrayBuffer());
      const note = parseNote(name, bytes);
      const id = note && note.platform === 'gemini' ? chatIdOf(note.url) : null;
      if (!note || !id) continue;

      onNote?.(collected.length + 1);

      if (chat === null) {
        const offset = offsetOf(note.created) ?? offsetOf(note.updated);
        chat = {
          id,
          title: note.title,
          path,
          dir,
          notes: [],
          userMinutes: new Set(),
          files: [],
          ...(offset !== undefined ? { offset } : {}),
        };
      }

      if (chat.id !== id) continue;

      chat.notes.push({ name, format });
      for (const msg of note.messages) {
        if (msg.role === 'user') {
          const minute = noteMinute(msg.time, timeZone, chat.offset);
          if (minute !== null) chat.userMinutes.add(minute);
        }
      }

      if (isSectionNote(format)) {
        for (const link of linkedFiles(decoder.decode(bytes))) {
          discoveredFiles.push(link);
        }
      }
    }

    if (chat !== null) {
      if (!chat.notes.some((n) => isSectionNote(n.format))) {
        discoveredFiles.push(...(await listSubfolderFiles(dir)));
      }
      chat.files = [...new Set(discoveredFiles)];
      collected.push(chat);
    }

    for (const sub of childDirs) {
      await scanDir(sub.handle, `${path}${sub.name}/`);
    }
  }

  await scanDir(root, '');
  return collected;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameDimensions(a: PictureSize, b: PictureSize): boolean {
  return (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]);
}

async function readRelativeFile(
  dir: FileSystemDirectoryHandle,
  relPath: string,
): Promise<Uint8Array | null> {
  const segments = relPath.split('/');
  if (segments.length === 0) return null;
  try {
    let current = dir;
    for (let i = 0; i < segments.length - 1; i++) {
      current = await current.getDirectoryHandle(segments[i]!);
    }
    const fh = await current.getFileHandle(segments[segments.length - 1]!);
    return new Uint8Array(await (await fh.getFile()).arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * Determine whether a chat folder already holds a matching file (exact bytes, or
 * identical/swapped dimensions for raster images), caching disk reads per run.
 */
export async function chatAlreadyHasFile(
  chat: SavedChat,
  takeoutName: string,
  bytes: Uint8Array,
  cache: Map<string, Uint8Array | null>,
): Promise<boolean> {
  const incomingSize = isImageFile(takeoutName) ? imageSize(bytes) : null;

  for (const relPath of chat.files) {
    const key = `${chat.path}${relPath}`;
    let existing = cache.get(key);
    if (existing === undefined) {
      existing = await readRelativeFile(chat.dir, relPath);
      cache.set(key, existing);
    }
    if (existing === null) continue;
    if (sameBytes(existing, bytes)) return true;
    if (incomingSize !== null && isImageFile(relPath)) {
      const existingSize = imageSize(existing);
      if (existingSize !== null && sameDimensions(incomingSize, existingSize)) return true;
    }
  }
  return false;
}

function splitExtension(name: string): [base: string, ext: string] {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

/**
 * Copy bytes into `<chat>/files/` under `desiredName`, reusing an existing
 * byte-identical copy if present or disambiguating case-insensitively with `(2)`, `(3)`, ...
 */
export async function placeFileInChat(
  chatDir: FileSystemDirectoryHandle,
  desiredName: string,
  bytes: Uint8Array,
): Promise<string> {
  const filesDir = await chatDir.getDirectoryHandle('files', { create: true });
  const occupiedLower = new Set<string>();

  for await (const handle of dirChildren(filesDir)) {
    if (handle.kind !== 'file') continue;
    const entryName = handle.name;
    occupiedLower.add(entryName.toLowerCase());
    const file = await handle.getFile();
    if (file.size === bytes.byteLength) {
      const existing = new Uint8Array(await file.arrayBuffer());
      if (sameBytes(existing, bytes)) return entryName;
    }
  }

  const [base, ext] = splitExtension(desiredName);
  let chosen = desiredName;
  for (let suffix = 2; occupiedLower.has(chosen.toLowerCase()); suffix++) {
    chosen = `${base} (${suffix})${ext}`;
  }

  const fh = await filesDir.getFileHandle(chosen, { create: true });
  const stream = await fh.createWritable();
  await stream.write(new Uint8Array(bytes));
  await stream.close();
  return chosen;
}
