/** Recognising images from their first bytes, and naming them to match. */
import type { Chat, ChatFile } from '../model/chat';
import { PARALLEL_FILES, runLimited } from '../tasks/limited';

export interface PictureKind {
  mime: string;
  ext: string;
}

interface Signature extends PictureKind {
  matches: (b: Uint8Array) => boolean;
}

const startsWith = (b: Uint8Array, at: number, expected: readonly number[]) =>
  expected.every((value, i) => b[at + i] === value);

const ascii = (text: string) => Array.from(text, (ch) => ch.charCodeAt(0));

const SIGNATURES: readonly Signature[] = [
  { mime: 'image/jpeg', ext: 'jpg', matches: (b) => startsWith(b, 0, [0xff, 0xd8, 0xff]) },
  { mime: 'image/png', ext: 'png', matches: (b) => startsWith(b, 0, [0x89, 0x50, 0x4e, 0x47]) },
  { mime: 'image/gif', ext: 'gif', matches: (b) => startsWith(b, 0, ascii('GIF8')) },
  {
    mime: 'image/webp',
    ext: 'webp',
    matches: (b) => startsWith(b, 0, ascii('RIFF')) && startsWith(b, 8, ascii('WEBP')),
  },
];

/** The picture type the bytes start with, or null. */
export function sniffPicture(bytes: Uint8Array): PictureKind | null {
  const hit = SIGNATURES.find((s) => s.matches(bytes));
  return hit ? { mime: hit.mime, ext: hit.ext } : null;
}

const be16 = (b: Uint8Array, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const le16 = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const be32 = (b: Uint8Array, at: number) => be16(b, at) * 0x10000 + be16(b, at + 2);

/** JPEG start-of-frame markers carry the size; C4, C8 and CC are other tables. */
const isFrameMarker = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

function jpegDimensions(b: Uint8Array): { width: number; height: number } | null {
  let at = 2;
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) return null;
    if (isFrameMarker(b[at + 1] ?? 0)) return { width: be16(b, at + 7), height: be16(b, at + 5) };
    at += 2 + be16(b, at + 2);
  }
  return null;
}

/** Pixel size read from the header, for PNG, GIF and JPEG; null otherwise. */
export function pictureDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  switch (sniffPicture(bytes)?.ext) {
    case 'png':
      return bytes.length >= 24 ? { width: be32(bytes, 16), height: be32(bytes, 20) } : null;
    case 'gif':
      return bytes.length >= 10 ? { width: le16(bytes, 6), height: le16(bytes, 8) } : null;
    case 'jpg':
      return jpegDimensions(bytes);
    default:
      return null;
  }
}

const EXT_FOR_MIME = new Map(SIGNATURES.map((s) => [s.mime, s.ext]));
const PICTURE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'bmp']);

/** Gives `name` the extension that `mime` calls for, replacing an image one. */
export function renameForMime(name: string, mime: string): string {
  const wanted = EXT_FOR_MIME.get(mime);
  if (!wanted) return name;
  const dot = name.lastIndexOf('.');
  const current = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  const normalized = current === 'jpeg' ? 'jpg' : current;
  if (normalized === wanted) return name;
  const stem = PICTURE_EXTS.has(current) ? name.slice(0, dot) : name;
  return `${stem}.${wanted}`;
}

/** True unless the name ends in `.` and one to five ASCII letters or digits. */
export function lacksExtension(name: string): boolean {
  return !/\.[A-Za-z0-9]{1,5}$/.test(name);
}

/**
 * Asks `sniff` for the real type of images a service re-encoded (or sent without an
 * extension) and renames them in place to match.
 */
export async function correctPictureNames(
  chat: Chat,
  sniff: (url: string) => Promise<string | null | undefined>,
): Promise<void> {
  const turns = [...chat.messages, ...chat.branches.flatMap((fork) => fork.messages)];
  const suspects = turns
    .flatMap((turn) => turn.attachments)
    .filter(
      (file) =>
        file.source?.kind === 'url' && (file.note === 'recompressed' || lacksExtension(file.name)),
    );
  await runLimited(suspects, PARALLEL_FILES, async (file: ChatFile) => {
    if (file.source?.kind !== 'url') return;
    const mime = await sniff(file.source.url).catch(() => null);
    if (!mime) return;
    file.name = renameForMime(file.name, mime);
    file.mime = mime;
  });
}
