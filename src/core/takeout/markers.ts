/** Takeout file names, Gemini chat ids, note section markers, and file links. */
import { baseName } from './intake';

export const SECTION_START = '<!-- chatintact:takeout -->';
export const SECTION_END = '<!-- /chatintact:takeout -->';

const TAKEOUT_SUFFIX = /-[0-9a-fA-F]{16}(\.[^./]+)?$/;
const IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|webp)$/i;
const NOTE_CHAT_ID = /gemini\.google\.com\/(?:u\/\d+\/)?(?:app|gem\/[^/]+)\/([0-9a-f]{16})/;
const LINK_REF = /(?:\]\(|href=")(files\/[^)"]+)/g;

/** Strip Takeout's `-<16-hex>` suffix before an optional final extension. */
export function cleanName(takeoutName: string): string {
  return takeoutName.replace(TAKEOUT_SUFFIX, (_whole, ext?: string) => ext ?? '');
}

/** Lower-cased stem of a file path's base name (dot-files keep their leading dot). */
export function fileStem(path: string): string {
  const leaf = baseName(path);
  const dot = leaf.lastIndexOf('.');
  const stem = dot > 0 ? leaf.slice(0, dot) : leaf;
  return stem.toLowerCase();
}

/** True for file names ending in a supported raster image extension. */
export function isImageFile(name: string): boolean {
  return IMAGE_EXTENSION.test(name);
}

/** Extract the 16-char lower-case Gemini chat id from a note's URL, or null. */
export function chatIdOf(url: string | null | undefined): string | null {
  if (url == null) return null;
  return NOTE_CHAT_ID.exec(url)?.[1] ?? null;
}

/** Remove an earlier Takeout section (if any) from a note's text. */
export function withoutSection(text: string): string {
  const start = text.indexOf(SECTION_START);
  if (start < 0) return text;
  const head = text.slice(0, start).trimEnd();
  const end = text.indexOf(SECTION_END, start + SECTION_START.length);
  const tail = end < 0 ? '' : text.slice(end + SECTION_END.length);
  return `${(head + tail).trimEnd()}\n`;
}

/** Distinct `files/...` paths referenced by a Markdown or HTML note outside the Takeout section. */
export function linkedFiles(text: string): string[] {
  const body = withoutSection(text);
  const found = new Set<string>();
  for (const hit of body.matchAll(LINK_REF)) {
    const raw = hit[1]!;
    try {
      found.add(decodeURI(raw));
    } catch {
      found.add(raw);
    }
  }
  return [...found];
}
