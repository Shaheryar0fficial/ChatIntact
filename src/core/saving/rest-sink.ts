/** Writing a chat into an Obsidian vault from the service worker, through the REST plugin. */
import type { SavedLocation } from '../results/kinds';
import type { Fetcher } from '../net/fetch-json';
import { sourceBlob } from './blob-fetch';
import { textMime, type ExportSink, type FileSource } from './file-source';
import type { ObsidianRest } from './rest-client';

type Run<A extends unknown[], R> = (...args: A) => Promise<R>;

export class ObsidianRestSink implements ExportSink {
  readonly id = 'obsidian';
  /** Obsidian writes each file itself; a few at a time keep it responsive. */
  readonly fileConcurrency = 2;
  readonly writeText: Run<[path: string, content: string], void>;
  /** The file is fetched here (with the user's cookies) and sent on as it is. */
  readonly writeFile: Run<[path: string, source: FileSource], void>;
  readonly removeFile: Run<[path: string], void>;
  readonly readText: Run<[path: string], string | null>;
  readonly finish: Run<[markdownPath: string], SavedLocation>;

  constructor(rest: ObsidianRest, fetcher: Fetcher = (url, init) => fetch(url, init)) {
    const put = async (path: string, content: Blob | Promise<Blob>) =>
      rest.write(path, await content);
    this.writeText = (path, content) => put(path, new Blob([content], { type: textMime(path) }));
    this.writeFile = (path, source) => put(path, sourceBlob(source, fetcher));
    this.removeFile = (path) => rest.remove(path);
    this.readText = (path) => rest.readText(path);
    this.finish = (markdownPath) => Promise.resolve({ kind: 'obsidian', path: markdownPath });
  }
}
