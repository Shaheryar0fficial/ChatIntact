/** Saving through `chrome.downloads` into the Downloads folder (runs in the service worker). */
import type { SavedLocation } from '../results/kinds';
import type { ExportSink, FileSource } from './file-source';
import { textMime } from './file-source';

export type ConflictAction = 'uniquify' | 'overwrite';

export interface DownloadRequest {
  url: string;
  /** Relative to Downloads, `/`-separated. */
  filename: string;
  conflictAction: ConflictAction;
}

export interface DownloadResult {
  finalPath: string;
  saveDialogSuspected: boolean;
}

/** What the sink needs from the outside; every call is awaited. */
export interface DownloadsSinkDeps {
  download(request: DownloadRequest): Promise<DownloadResult>;
  createBlobUrl(text: string, mime: string): Promise<string>;
  createDocxUrl?(markdown: string, title: string): Promise<string>;
  revokeBlobUrl(url: string): Promise<void>;
  /** Picks the folder to use from the export registry; `reuse` keeps the path as it is. */
  reserveFolder?(path: string, reuse: boolean): Promise<string>;
  /** Deletes a file this extension downloaded. */
  removeDownloaded?(path: string): Promise<void>;
}

export interface DownloadsSinkOptions {
  /** The export root below Downloads, as safe segments; empty means Downloads itself. */
  root: readonly string[];
  conflictAction: ConflictAction;
}

/** Chrome renames a file to match a known type, so generated text goes out untyped. */
const NEUTRAL_MIME = 'application/octet-stream';

export class DownloadsSink implements ExportSink {
  readonly id = 'downloads';
  /** One at a time: the Save As guess reads an export's downloads in turn. */
  readonly fileConcurrency = 1;
  /** Becomes true once any download looked like it was moved by a Save As dialog. */
  saveDialogSuspected = false;

  readonly resolve: (path: string) => string;
  readonly removeFile: (path: string) => Promise<void>;
  /** The folder to write a chat into; with a registry, one not issued before. */
  readonly prepareFolder: (folderPath: string) => Promise<string>;
  readonly writeText: (path: string, content: string) => Promise<void>;
  readonly writeFile: (path: string, source: FileSource) => Promise<void>;
  /** Where the saved chat's note is, as the user should be told. */
  readonly finish: (markdownPath: string) => Promise<SavedLocation>;

  constructor(deps: DownloadsSinkDeps, options: DownloadsSinkOptions) {
    const { root, conflictAction } = options;
    // Where the latest download really went, when a dialog is suspected.
    let movedTo = '';

    this.resolve = (path) => root.concat(path).join('/');

    const download = async (url: string, path: string) => {
      const { finalPath, saveDialogSuspected } = await deps.download({
        url,
        filename: this.resolve(path),
        conflictAction,
      });
      movedTo = saveDialogSuspected ? finalPath : '';
      this.saveDialogSuspected ||= saveDialogSuspected;
    };
    /** Downloads from a temporary URL, which is revoked whatever happens. */
    const throughTemporaryUrl = async (path: string, make: Promise<string>) => {
      const url = await make;
      try {
        await download(url, path);
      } finally {
        await deps.revokeBlobUrl(url);
      }
    };

    this.removeFile = async (path) => {
      await deps.removeDownloaded?.(this.resolve(path));
    };
    this.prepareFolder = async (folderPath) => {
      if (!deps.reserveFolder) return folderPath;
      const prefix = root.map((segment) => `${segment}/`).join('');
      const picked = await deps.reserveFolder(prefix + folderPath, conflictAction === 'overwrite');
      return picked.substring(prefix.length);
    };
    this.writeFile = async (path, source) => {
      if (source.kind === 'url') return download(source.url, path);
      if (source.kind === 'text') {
        return throughTemporaryUrl(path, deps.createBlobUrl(source.text, NEUTRAL_MIME));
      }
      if (source.kind === 'blob') {
        throw new Error('DownloadsSink cannot write a Blob: pass a URL or text instead');
      }
      if (!deps.createDocxUrl) throw new Error('DownloadsSink cannot make a Word note');
      return throughTemporaryUrl(path, deps.createDocxUrl(source.markdown, source.title));
    };
    this.writeText = (path, content) =>
      this.writeFile(path, { kind: 'text', text: content, mime: textMime(path) });
    this.finish = (markdownPath) =>
      // An empty place (Chrome gave no path) is as good as none.
      Promise.resolve(
        movedTo
          ? { kind: 'absolute', path: movedTo }
          : { kind: 'downloads', path: this.resolve(markdownPath) },
      );
  }
}
