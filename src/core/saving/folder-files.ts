/** Writing files into the folder the user picked (File System Access, offscreen document). */
import { CodedError } from '../errors/codes';
import { divideName } from '../names/segments';
import type { Fetcher } from '../net/fetch-json';
import { sourceBlob } from './blob-fetch';
import type { FileSource } from './file-source';

/** Whether `problem` is a DOMException with one of these names. */
const isNamed = (problem: unknown, ...names: string[]): boolean =>
  problem instanceof DOMException && names.includes(problem.name);

/** Turns a missing-thing error into `fallback`; every other error goes on. */
const orElse =
  <T>(fallback: T) =>
  (problem: unknown) => {
    if (isNamed(problem, 'NotFoundError')) return fallback;
    throw problem;
  };

export class FolderWriter {
  /** The chosen folder's name. */
  readonly name: string;
  /** Whether a file (or a folder under that name) is at `path`. */
  readonly exists: (path: string) => Promise<boolean>;
  /** `path` if nothing is there, else the first of `name (2)`, `name (3)`… that is free. */
  readonly freePath: (path: string, kind: 'file' | 'folder') => Promise<string>;
  /** Writes the file, replacing any file already there. Nothing is touched if reading fails. */
  readonly write: (path: string, source: FileSource) => Promise<void>;
  /** The file's text, or null when the file or a folder on the way is missing. */
  readonly readText: (path: string) => Promise<string | null>;
  /** Deletes one file; a missing file or folder is fine. */
  readonly remove: (path: string) => Promise<void>;

  constructor(
    root: FileSystemDirectoryHandle,
    fetcher: Fetcher = (address, init) => fetch(address, init),
  ) {
    this.name = root.name;

    /** The folder holding `path`'s file and the file's name; folders are made when asked. */
    const locate = async (path: string, create: boolean) => {
      const parts = path.split('/');
      const fileName = parts.pop() as string;
      const parent = await parts
        .filter(Boolean)
        .reduce(
          (above, folder) => above.then((dir) => dir.getDirectoryHandle(folder, { create })),
          Promise.resolve(root),
        );
      return { parent, fileName };
    };

    this.exists = async (path) => {
      const place = await locate(path, false).catch(orElse(null));
      if (place === null) return false;
      return place.parent.getFileHandle(place.fileName).then(
        () => true,
        (problem: unknown) =>
          isNamed(problem, 'TypeMismatchError') ? true : orElse(false)(problem),
      );
    };
    this.freePath = async (path, kind) => {
      if (!(await this.exists(path))) return path;
      const cut = path.lastIndexOf('/') + 1;
      const { base, ext } =
        kind === 'file' ? divideName(path.slice(cut)) : { base: path.slice(cut), ext: '' };
      const numbered = (copy: number) => `${path.slice(0, cut)}${base} (${copy})${ext}`;
      let copy = 2;
      while (await this.exists(numbered(copy))) copy += 1;
      return numbered(copy);
    };
    this.write = async (path, source) => {
      const blob = await sourceBlob(source, fetcher);
      const { parent, fileName } = await locate(path, true);
      const writable = await (
        await parent.getFileHandle(fileName, { create: true })
      ).createWritable();
      await writable
        .write(blob)
        .then(() => writable.close())
        .catch(async (problem: unknown) => {
          await writable.abort().catch(() => undefined);
          throw problem;
        });
    };
    this.readText = async (path) => {
      const found = await locate(path, false)
        .then(({ parent, fileName }) => parent.getFileHandle(fileName))
        .catch(orElse(null));
      // Once the file is found, a failure to read it is a real problem.
      return found === null ? null : (await found.getFile()).text();
    };
    this.remove = async (path) => {
      await locate(path, false)
        .then(({ parent, fileName }) => parent.removeEntry(fileName))
        .catch(orElse(undefined));
    };
  }
}

/** Ensures the user still grants read-write access to the chosen folder. */
async function verifyAccess(root: FileSystemDirectoryHandle): Promise<void> {
  const state = await root.queryPermission({ mode: 'readwrite' });
  if (state === 'granted') return;
  throw new CodedError('folder-permission', `No write access to ${root.name}: ${state}`);
}

/** Problems with the whole folder (as opposed to one file) that stop an export. */
export async function checkFolder(root: FileSystemDirectoryHandle): Promise<void> {
  await verifyAccess(root);
  const peek = async (): Promise<void> => {
    const entries = root.keys();
    await entries.next();
  };
  await peek().catch((problem: unknown) => {
    if (isNamed(problem, 'NotFoundError')) {
      throw new CodedError('folder-missing', `Folder ${root.name} is not available`);
    }
    throw problem;
  });
}
