/** Offscreen document handlers that read and write the folder the user picked. */
import { CodedError } from '../errors/codes';
import type { Handlers } from '../messaging/routes';
import { failureReason, sourceBlob } from './blob-fetch';
import { canUseFolders, loadFolderHandle } from './folder-db';
import { checkFolder, FolderWriter } from './folder-files';
import { forWrite } from './word-notes';
import { readableCopies } from '../../sinks/readable-copies';

/** The folder's writer, once opened; reused for the rest of the document's life. */
let current: FolderWriter | null = null;

/** Opens the chosen folder afresh (checking that it is usable) and keeps its writer. */
export async function openFolder(): Promise<FolderWriter> {
  if (!canUseFolders()) {
    throw new CodedError('folder-unsupported', 'This browser cannot write into a chosen folder');
  }
  const handle = await loadFolderHandle();
  if (handle === null) throw new CodedError('folder-not-chosen', 'No folder chosen');
  await checkFolder(handle);
  return (current = new FolderWriter(handle));
}

export const folder = (): Promise<FolderWriter> =>
  current ? Promise.resolve(current) : openFolder();

/**
 * Runs one file's job. A problem with one file becomes a reason in the reply; only coded
 * errors (the whole folder is unusable) are thrown on.
 */
export function attempt<T extends object>(job: () => Promise<T>) {
  return job().then(
    (extra) => ({ ok: true as const, ...extra }),
    (problem: unknown) => {
      if (problem instanceof CodedError) throw problem;
      return { ok: false as const, reason: failureReason(problem) };
    },
  );
}

export const folderHandlers: Handlers<'offscreen'> = {
  'folder:prepare': async ({ folderPath, overwrite }) => {
    const dir = await openFolder();
    return {
      folder: dir.name,
      folderPath: await (overwrite ? folderPath : dir.freePath(folderPath, 'folder')),
    };
  },
  'folder:write': async ({ path, source }) => {
    const dir = await folder();
    return attempt(async () => {
      const blob = await sourceBlob(await forWrite(path, source));
      await dir.write(path, { kind: 'blob', blob });
      // Notes and Word files get no readable copies; a copy that fails is not an error.
      const copies = source.kind === 'url' ? await readableCopies(path, blob) : [];
      const saved: string[] = [];
      for (const copy of copies) {
        await dir.write(copy.path, { kind: 'blob', blob: copy.blob }).then(
          () => saved.push(copy.path),
          () => undefined,
        );
      }
      const firstCopy = copies[0];
      return {
        bytes: blob.size,
        ...(firstCopy && saved.includes(firstCopy.path) ? { readable: firstCopy.path } : {}),
      };
    });
  },
  'folder:remove': async ({ path }) => {
    const dir = await folder();
    return attempt(() => dir.remove(path).then(() => ({})));
  },
  'folder:read': async ({ path }) => ({ text: await (await folder()).readText(path) }),
  'vault:rules': async () => {
    const dir = await openFolder();
    return { name: dir.name, appJson: await dir.readText('.obsidian/app.json') };
  },
};
