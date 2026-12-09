/** Offscreen document handlers that need no folder or archive: blob URLs, the clipboard, image sniffing. */
import { sniffPicture } from '../images/sniff';
import type { Handlers } from '../messaging/routes';
import { keepPrefetched, sourceBlob } from './blob-fetch';
import { docxBlob } from './word-notes';

/** How many leading bytes tell what kind of picture a file is. */
const HEAD = 16;

/** The start of a file downloaded whole (and kept, so the write that follows needs no second download). */
async function headOfDownload(url: string): Promise<Uint8Array> {
  const blob = await sourceBlob({ kind: 'url', url });
  keepPrefetched(url, blob);
  return new Uint8Array(await blob.slice(0, HEAD).arrayBuffer());
}

/** The start of a file, reading only as much of the stream as that takes. */
async function headOfStream(url: string): Promise<Uint8Array | null> {
  const response = await fetch(url, { credentials: 'include' });
  if (!response.ok || !response.body) return null;
  const reader = response.body.getReader();
  const gathered: number[] = [];
  while (gathered.length < HEAD) {
    const { done, value } = await reader.read();
    if (done) break;
    gathered.push(...value.subarray(0, HEAD - gathered.length));
  }
  await reader.cancel().catch(() => undefined);
  return Uint8Array.from(gathered);
}

/** The picture type of the file at `url`, or null (also for any error). */
async function pictureTypeAt(url: string, download: boolean): Promise<string | null> {
  try {
    const head = await (download ? headOfDownload(url) : headOfStream(url));
    return (head && sniffPicture(head)?.mime) ?? null;
  } catch {
    return null;
  }
}

/** Copies text with a hidden textarea: `navigator.clipboard` needs focus, which this page lacks. */
function copyViaTextarea(text: string): void {
  const box = Object.assign(document.createElement('textarea'), { value: text });
  document.body.append(box);
  box.select();
  const copied = (() => {
    try {
      return document.execCommand('copy');
    } finally {
      box.remove();
    }
  })();
  if (!copied) throw new Error('The clipboard refused the text');
}

const urlOf = (blob: Blob) => ({ url: URL.createObjectURL(blob) });

export const mediaHandlers: Handlers<'offscreen'> = {
  'file:sniff': async ({ url, keep }) => ({ mime: await pictureTypeAt(url, keep) }),
  'blob:create': ({ text, mime }) => urlOf(new Blob([text], { type: mime })),
  'docx:create': async ({ markdown, title }) => urlOf(await docxBlob(null, { markdown, title })),
  'blob:revoke': ({ url }) => (URL.revokeObjectURL(url), null),
  'clipboard:write': ({ text }) => (copyViaTextarea(text), null),
};
