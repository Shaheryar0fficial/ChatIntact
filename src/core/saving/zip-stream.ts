/** Building one ZIP archive as files arrive, with output kept as blobs right away. */
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { divideName } from '../names/segments';

/** Extensions of files that are compressed already, so they are stored as they are. */
const PACKED = new Set(
  (
    '.png .jpg .jpeg .gif .webp .avif .heic ' +
    '.mp3 .m4a .mp4 .mov .webm .ogg ' +
    '.zip .gz .tgz .7z .rar .bz2 .xz ' +
    '.docx .xlsx .pptx .odt .ods .odp .epub .pdf .woff .woff2'
  ).split(' '),
);

/** Whether a file is worth deflating: false for formats that are packed already. */
export function shouldCompress(path: string): boolean {
  const fileName = path.slice(path.lastIndexOf('/') + 1);
  return !PACKED.has(divideName(fileName).ext.toLowerCase());
}

/** `sha256:` and the 64 hex digits of the file's SHA-256: equal keys mean equal files. */
export async function contentKey(blob: Blob): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return 'sha256:' + Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export interface KnownFile {
  path: string;
  bytes: number;
}

/** Starts a ZIP stream whose output is gathered into one blob. */
function startStream(onSize: (bytes: number) => void) {
  const pieces: Blob[] = [];
  const done = {} as {
    promise: Promise<Blob>;
    resolve: (blob: Blob) => void;
    reject: (problem: unknown) => void;
  };
  done.promise = new Promise<Blob>((resolve, reject) => Object.assign(done, { resolve, reject }));
  // A stream error before anyone reads the result must not become an unhandled rejection.
  done.promise.catch(() => undefined);
  const zip = new Zip((problem, chunk, last) => {
    if (problem) {
      done.reject(problem);
      return;
    }
    onSize(chunk.length);
    pieces.push(new Blob([chunk]));
    if (last) done.resolve(new Blob(pieces, { type: 'application/zip' }));
  });
  return { zip, result: done.promise };
}

export class ZipBuilder {
  /** Bytes of archive produced so far. */
  size = 0;

  private readonly stream: ReturnType<typeof startStream>;
  /** Calls to `add` run one after another, in call order. */
  private lastAdd: Promise<unknown> = Promise.resolve();
  /** Known files, by folder and key. */
  private readonly known = new Map<string, KnownFile>();

  constructor() {
    this.stream = startStream((bytes) => {
      this.size += bytes;
    });
  }

  /** Adds a file under exactly `path`. A failure to read it leaves the archive as it was. */
  add(path: string, data: Blob): Promise<void> {
    const mine = this.lastAdd.then(() =>
      data.arrayBuffer().then((buffer) => {
        const entry = shouldCompress(path)
          ? new ZipDeflate(path, { level: 6 })
          : new ZipPassThrough(path);
        this.stream.zip.add(entry);
        entry.push(new Uint8Array(buffer), true);
      }),
    );
    this.lastAdd = mine.catch(() => undefined);
    return mine;
  }

  /** Ends the archive once every added file is in, and gives it as one blob. */
  finish(): Promise<Blob> {
    return this.lastAdd.then(() => {
      this.stream.zip.end();
      return this.stream.result;
    });
  }

  /** Stops the stream: nothing more is produced and no blob is delivered. */
  abort(): void {
    this.stream.zip.terminate();
  }

  private slot(path: string, key: string): string {
    return JSON.stringify([path.slice(0, path.lastIndexOf('/') + 1), key]);
  }

  /** The file recorded under `key` in the same folder as `path`, if any. */
  sameFile(path: string, key: string): KnownFile | null {
    return this.known.get(this.slot(path, key)) ?? null;
  }

  /** Records a file under `key` in its folder; the first record for a folder and key stays. */
  remember(path: string, key: string, bytes: number): void {
    const where = this.slot(path, key);
    if (!this.known.has(where)) this.known.set(where, { path, bytes });
  }
}
