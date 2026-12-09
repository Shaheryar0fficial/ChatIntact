/** Saving into the folder the user picked, through the offscreen document. */
import type { SavedLocation } from '../results/kinds';
import {
  check,
  transferable,
  SavedFiles,
  type OffscreenFiles,
  type SavedFileInfo,
} from './offscreen-api';
import { textMime, type ExportSink, type FileSource } from './file-source';

export class FolderSink implements ExportSink {
  readonly id = 'folder';
  /** Reserves the chat's folder; the answer may have a number added to avoid a clash. */
  readonly prepareFolder: (folderPath: string) => Promise<string>;
  readonly writeText: (path: string, content: string) => Promise<void>;
  readonly writeFile: (path: string, source: FileSource) => Promise<void>;
  readonly savedFile: (path: string) => SavedFileInfo | undefined;
  readonly removeFile: (path: string) => Promise<void>;
  readonly readText: (path: string) => Promise<string | null>;
  readonly finish: (markdownPath: string) => Promise<SavedLocation>;

  constructor(api: OffscreenFiles, overwrite: boolean) {
    const notes = new SavedFiles();
    let folder = '';

    this.prepareFolder = (folderPath) =>
      api.prepareFolder(folderPath, overwrite).then((answer) => {
        folder = answer.folder;
        return answer.folderPath;
      });
    this.writeFile = async (path, source) => {
      const outgoing = transferable(source);
      notes.record(path, await api.writeToFolder(path, outgoing));
    };
    this.writeText = (path, content) =>
      this.writeFile(path, { kind: 'text', text: content, mime: textMime(path) });
    this.savedFile = (path) => notes.get(path);
    this.removeFile = async (path) => {
      const reply = await api.removeFromFolder(path);
      check(reply);
    };
    this.readText = (path) => api.readFromFolder(path);
    this.finish = (markdownPath) => Promise.resolve({ kind: 'folder', folder, path: markdownPath });
  }
}
