/** One ZIP archive built in the offscreen document, possibly in several parts. */
import { DownloadInterruptedError } from '../../background/downloader';
import { CodedError } from '../errors/codes';
import type { SavedLocation } from '../results/kinds';
import type { ConflictAction, DownloadRequest, DownloadResult } from './downloads';
import type { FileSource } from './file-source';
import { SavedFiles, transferable, type OffscreenFiles, type SavedFileInfo } from './offscreen-api';

export type ZipTarget =
  | {
      kind: 'downloads';
      /** The export root relative to Downloads. */
      root: readonly string[];
      conflictAction: ConflictAction;
      download(request: DownloadRequest): Promise<DownloadResult>;
    }
  | { kind: 'folder'; overwrite: boolean };

/** What a restarted service worker needs to pick an archive up again. */
export interface ZipArchiveState {
  /** Null between two parts. */
  zipId: string | null;
  name: string;
  folders: string[];
}

/** A cancelled save dialog is the user's choice, not a failure. */
function cancelledOrSame(problem: unknown): unknown {
  const cancelled =
    problem instanceof DownloadInterruptedError && problem.reason === 'USER_CANCELED';
  return cancelled
    ? new CodedError('save-cancelled', 'The user cancelled saving the archive')
    : problem;
}

/** Saves the closed archive through the Downloads target; the temporary URL is always revoked. */
async function saveByDownload(
  api: OffscreenFiles,
  where: Extract<ZipTarget, { kind: 'downloads' }>,
  id: string,
  fileName: string,
): Promise<SavedLocation> {
  const url = await api.closeZipToUrl(id);
  try {
    const { finalPath, saveDialogSuspected } = await where.download({
      url,
      filename: [...where.root, fileName].join('/'),
      conflictAction: where.conflictAction,
    });
    if (saveDialogSuspected) return { kind: 'absolute', path: finalPath };
    // Chrome may have added " (1)" to the name, so the name it chose is the one reported.
    const chosen = finalPath.slice(
      Math.max(finalPath.lastIndexOf('/'), finalPath.lastIndexOf('\\')) + 1,
    );
    return { kind: 'downloads', path: [...where.root, chosen].join('/') };
  } catch (problem) {
    throw cancelledOrSame(problem);
  } finally {
    await api.revokeBlobUrl(url);
  }
}

export class ZipArchive {
  /** The file name, such as `Chat - 2026-10-13 (Claude).zip`. */
  name: string;
  /** Bytes of the open part, as reported after the last file. */
  declare readonly size: number;
  declare readonly isOpen: boolean;

  readonly snapshot: () => ZipArchiveState;
  /** The folders the current conversation took, so they can be given back if its part is lost. */
  readonly takeReserved: () => string[];
  readonly release: (folders: string[]) => void;
  /** Forgets an open part the offscreen document no longer has; the next file starts a new one. */
  readonly reset: () => void;
  readonly open: () => Promise<void>;
  /** A folder name not used in this archive yet, compared without regard to case. */
  readonly reserveFolder: (folderPath: string) => string;
  readonly add: (path: string, source: FileSource) => Promise<void>;
  readonly savedFile: (path: string) => SavedFileInfo | undefined;
  /** Finishes the archive and saves it; the part is closed even if saving fails. */
  readonly close: () => Promise<SavedLocation>;
  readonly discard: () => Promise<void>;

  constructor(api: OffscreenFiles, target: ZipTarget, name = '', restored?: ZipArchiveState) {
    this.name = restored?.name ?? name;
    // Every conversation folder in the archive (all parts), in lower case.
    const taken = new Set(restored?.folders ?? []);
    const notes = new SavedFiles();
    let id = restored?.zipId ?? null;
    let bytes = 0;
    let reserved: string[] = [];
    const needId = (): string => {
      if (id === null) throw new Error('The archive is not open');
      return id;
    };

    Object.defineProperties(this, {
      size: { get: () => bytes },
      isOpen: { get: () => id !== null },
    });

    this.snapshot = () => ({ zipId: id, name: this.name, folders: Array.from(taken) });
    this.takeReserved = () => reserved.splice(0);
    this.release = (folders) => folders.forEach((folder) => taken.delete(folder));
    this.reset = () => {
      [id, bytes, reserved] = [null, 0, []];
    };
    this.open = async () => {
      id ??= await api.openZip();
    };
    this.reserveFolder = (folderPath) => {
      const numbered = (copy: number) => (copy < 2 ? folderPath : `${folderPath} (${copy})`);
      let copy = 1;
      while (taken.has(numbered(copy).toLowerCase())) copy += 1;
      const chosen = numbered(copy);
      taken.add(chosen.toLowerCase());
      reserved.push(chosen.toLowerCase());
      return chosen;
    };
    this.add = async (path, source) => {
      const mine = needId();
      const outgoing = transferable(source);
      const reply = await api.addToZip(mine, path, outgoing);
      notes.record(path, reply);
      if (reply.ok && reply.size !== undefined) bytes = reply.size;
    };
    this.savedFile = (path) => notes.get(path);
    this.close = async () => {
      const mine = needId();
      [id, bytes] = [null, 0];
      if (target.kind === 'downloads') return saveByDownload(api, target, mine, this.name);
      const { folder, path } = await api.closeZipToFolder(mine, this.name, target.overwrite);
      return { kind: 'folder', folder, path };
    };
    this.discard = async () => {
      if (id === null) return;
      const forgotten = id;
      id = null;
      await api.discardZip(forgotten);
    };
  }
}
