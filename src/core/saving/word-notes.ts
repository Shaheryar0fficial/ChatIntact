/**
 * Word notes made in the offscreen document. A note embeds the chat's images, so the
 * images it will show are kept here (by their path in the export) from their write
 * until the note's.
 */
import { renderDocx } from '../../render/docx';
import { sourceBlob } from './blob-fetch';
import type { FileSource } from './file-source';

/** More images than this are not kept: the oldest go, so a stopped export frees memory. */
const MAX_KEPT = 60;

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Images waiting for their note, oldest first. */
let shelf: { path: string; blob: Blob }[] = [];

function putOnShelf(path: string, blob: Blob): void {
  shelf = [...shelf.filter((item) => item.path !== path), { path, blob }].slice(-MAX_KEPT);
}

/** Takes every image whose path starts with `folder` off the shelf, in the order kept. */
function takeFrom(folder: string): { path: string; blob: Blob }[] {
  const taken = shelf.filter((item) => item.path.startsWith(folder));
  shelf = shelf.filter((item) => !taken.includes(item));
  return taken;
}

/** A path with `.` and empty parts skipped and `..` stepping back up. */
const normalize = (path: string): string =>
  path
    .split('/')
    .reduce<string[]>(
      (way, part) =>
        part === '..' ? way.slice(0, -1) : part === '' || part === '.' ? way : [...way, part],
      [],
    )
    .join('/');

/**
 * The note as a Word document. Images kept for notes in the same folder (all of them for
 * a note at the top) are used by it and then forgotten, shown or not. A null path (a note
 * saved alone) takes none.
 */
export async function docxBlob(
  path: string | null,
  note: { markdown: string; title: string },
): Promise<Blob> {
  const folder = (path ?? '').slice(0, (path ?? '').lastIndexOf('/') + 1);
  const mine = path === null ? [] : takeFrom(folder);
  const pictures = new Map(
    await Promise.all(
      mine.map(
        async ({ path: where, blob }) => [where, new Uint8Array(await blob.arrayBuffer())] as const,
      ),
    ),
  );
  const bytes = renderDocx(note.markdown, note.title, (href) =>
    pictures.get(normalize(folder + href)),
  );
  return new Blob([bytes as BlobPart], { type: DOCX_MIME });
}

/** What a sink should write for `source` at `path`. */
export async function forWrite(path: string, source: FileSource): Promise<FileSource> {
  switch (source.kind) {
    case 'docx':
      return { kind: 'blob', blob: await docxBlob(path, source) };
    case 'url': {
      if (!source.forNote) return source;
      const blob = await sourceBlob(source);
      putOnShelf(path, blob);
      return { kind: 'blob', blob };
    }
    default:
      return source;
  }
}
