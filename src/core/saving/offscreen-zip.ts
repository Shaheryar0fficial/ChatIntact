/** Offscreen document handlers that build ZIP archives. */
import type { Handlers } from '../messaging/routes';
import type { WriteReply } from '../messaging/shapes';
import { readableCopies } from '../../sinks/readable-copies';
import { sourceBlob } from './blob-fetch';
import { ArchiveStore } from './archive-store';
import type { FileSource } from './file-source';
import { attempt, openFolder } from './offscreen-folder';
import { forWrite } from './word-notes';
import { contentKey, type KnownFile, type ZipBuilder } from './zip-stream';

const archives = new ArchiveStore();
/** Saves of closed archives into the folder, by archive id: written once. */
const savedToFolder = new Map<string, Promise<{ folder: string; path: string }>>();

/** What putting one file into an archive came to: it was already there, or it was added. */
type Added = { same: KnownFile } | { bytes: number; readable?: string };

async function putInArchive(archive: ZipBuilder, path: string, source: FileSource): Promise<Added> {
  const byLink = source.kind === 'url' ? `url:${source.url}` : null;
  const seenLink = byLink && archive.sameFile(path, byLink);
  if (seenLink) return { same: seenLink };

  const blob = await sourceBlob(await forWrite(path, source));
  const byContent = source.kind === 'url' ? await contentKey(blob) : null;
  // Check and record with no wait in between, so two copies arriving at once are caught.
  const twin = byContent && archive.sameFile(path, byContent);
  if (twin) {
    if (byLink) archive.remember(twin.path, byLink, twin.bytes);
    return { same: twin };
  }
  for (const key of [byLink, byContent]) if (key) archive.remember(path, key, blob.size);

  await archive.add(path, blob);
  const copies = source.kind === 'url' ? await readableCopies(path, blob) : [];
  for (const copy of copies) await archive.add(copy.path, copy.blob);
  return { bytes: blob.size, ...(copies[0] ? { readable: copies[0].path } : {}) };
}

/** Closes the archive and writes it into the chosen folder under a free (or the given) name. */
async function closeIntoFolder(id: string, path: string, overwrite: boolean) {
  const blob = await archives.close(id);
  const dir = await openFolder();
  const name = await (overwrite ? path : dir.freePath(path, 'file'));
  await dir.write(name, { kind: 'blob', blob });
  return { folder: dir.name, path: name };
}

export const zipHandlers: Handlers<'offscreen'> = {
  'zip:open': () => ({ id: archives.openArchive() }),
  'zip:add': async ({ id, path, source }): Promise<WriteReply> => {
    const archive = archives.get(id);
    const result = await attempt(() => putInArchive(archive, path, source));
    if (!result.ok) return result;
    if ('same' in result) {
      return { ok: true, size: archive.size, bytes: result.same.bytes, sameAs: result.same.path };
    }
    return {
      ok: true,
      size: archive.size,
      bytes: result.bytes,
      ...(result.readable ? { readable: result.readable } : {}),
    };
  },
  'zip:close-to-url': async ({ id }) => ({ url: URL.createObjectURL(await archives.close(id)) }),
  'zip:close-to-folder': ({ id, path, overwrite }) => {
    let work = savedToFolder.get(id);
    if (!work) {
      const started = (work = closeIntoFolder(id, path, overwrite));
      savedToFolder.set(id, started);
      // A failed save may be tried again.
      started.catch(() => savedToFolder.get(id) === started && savedToFolder.delete(id));
    }
    return work;
  },
  'zip:discard': ({ id }) => (archives.discard(id), null),
};
