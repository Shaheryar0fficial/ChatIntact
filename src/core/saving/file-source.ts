/**
 * What a place to save to is asked to write, and the shape every such place has.
 */
import type { SavedLocation } from '../results/kinds';

/** A file to save: where its bytes come from. */
export type FileSource =
  | {
      kind: 'url';
      url: string;
      /** An image that a Word note will embed. */
      forNote?: boolean;
      /** Other links to the same file, tried in order when `url` fails. */
      fallbacks?: string[];
      /** The file is not a web page: a page coming back means the user is signed out. */
      rejectHtml?: boolean;
      /** Bytes the service says the file has. */
      expectedSize?: number;
    }
  | { kind: 'blob'; blob: Blob }
  | { kind: 'text'; text: string; mime: string }
  | { kind: 'docx'; markdown: string; title: string };

/** The sources that may travel between extension parts (a Blob may not). */
export type SendableSource = Exclude<FileSource, { kind: 'blob' }>;

/** A place a chat's files are written to. Paths are relative to its root and already safe. */
export interface ExportSink {
  readonly id: string;
  writeText(path: string, content: string): Promise<void>;
  writeFile(path: string, source: FileSource): Promise<void>;
}

/** The result of `finish` on sinks that report where everything went. */
export type SinkOutcome = SavedLocation;

const MIME_BY_ENDING: readonly (readonly [string, string])[] = [
  ['.html', 'text/html'],
  ['.json', 'application/json'],
];

/** The type a note or report is written with, chosen by its (case-sensitive) ending. */
export function textMime(path: string): string {
  const hit = MIME_BY_ENDING.find(([ending]) => path.endsWith(ending));
  return hit ? hit[1] : 'text/markdown';
}
