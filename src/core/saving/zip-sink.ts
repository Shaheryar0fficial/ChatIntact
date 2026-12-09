/** Writes one conversation into a ZIP archive, alone or as part of a bulk export. */
import type { SavedLocation } from '../results/kinds';
import { textMime, type ExportSink, type FileSource } from './file-source';
import type { OffscreenFiles, SavedFileInfo } from './offscreen-api';
import { ZipArchive, type ZipTarget } from './zip-archive';

export class ZipSink implements ExportSink {
  readonly id = 'zip';
  readonly prepareFolder: (folderPath: string) => Promise<string>;
  readonly writeText: (path: string, content: string) => Promise<void>;
  readonly writeFile: (path: string, source: FileSource) => Promise<void>;
  readonly savedFile: (path: string) => SavedFileInfo | undefined;
  readonly finish: (markdownPath: string) => Promise<SavedLocation>;
  readonly abort: () => Promise<void>;

  /** `new ZipSink(archive)` shares an archive the job closes; `new ZipSink(api, target)` owns one. */
  constructor(archive: ZipArchive);
  constructor(api: OffscreenFiles, target: ZipTarget);
  constructor(first: ZipArchive | OffscreenFiles, target?: ZipTarget) {
    const shared = first instanceof ZipArchive;
    const archive = shared ? first : new ZipArchive(first, target as ZipTarget);

    this.prepareFolder = async (folderPath) => {
      if (!shared) archive.name = folderPath.split('/').slice(-1)[0] + '.zip';
      await archive.open();
      return shared ? archive.reserveFolder(folderPath) : folderPath;
    };
    this.writeFile = (path, source) => archive.add(path, source);
    this.writeText = (path, content) =>
      archive.add(path, { kind: 'text', text: content, mime: textMime(path) });
    this.savedFile = (path) => archive.savedFile(path);
    this.finish = async (markdownPath) =>
      shared ? { kind: 'archive', archive: archive.name, path: markdownPath } : archive.close();
    this.abort = async () => {
      if (!shared) await archive.discard();
    };
  }
}
