/** Extract searchable text from chat attachment files (plain text, code, Office). */
import { unzipSync } from 'fflate';
import { classifyAttachmentExt, extensionOf } from './kinds';
import { collectTextRuns, collectWordParagraphs, decodeUtf8, wordFragmentText } from './xml';

const BINARY_PROBE_BYTES = 4096;
const MAX_TEXT_UNITS = 2_000_000;
const PPTX_SLIDE_NAME = /^ppt\/slides\/slide\d+\.xml$/;

function selectOfficeEntry(ext: string, entryName: string): boolean {
  switch (ext) {
    case 'docx':
      return entryName === 'word/document.xml';
    case 'xlsx':
      return entryName === 'xl/sharedStrings.xml' || entryName.startsWith('xl/worksheets/sheet');
    case 'pptx':
      return PPTX_SLIDE_NAME.test(entryName);
    default:
      return false;
  }
}

function readOfficeText(ext: string, bytes: Uint8Array): string | null {
  let parts: Record<string, Uint8Array>;
  try {
    parts = unzipSync(bytes, { filter: (file) => selectOfficeEntry(ext, file.name) });
  } catch {
    return null;
  }

  const orderedNames = Object.keys(parts).sort((left, right) =>
    left.localeCompare(right, 'en', { numeric: true }),
  );
  if (orderedNames.length === 0) return null;

  const sections: string[] = [];
  for (const partName of orderedNames) {
    const raw = parts[partName];
    if (!raw) continue;
    const xml = decodeUtf8(raw);
    if (ext === 'docx') {
      sections.push(collectWordParagraphs(xml).map(wordFragmentText).join('\n'));
    } else {
      const glue = ext === 'xlsx' ? ' ' : '\n';
      sections.push(collectTextRuns(xml).join(glue));
    }
  }
  return sections.join('\n\n');
}

function containsNullByte(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, BINARY_PROBE_BYTES);
  for (let i = 0; i < limit; i += 1) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

/** Extract searchable plain text from an attachment, or null if unsupported/empty/binary. */
export function fileText(name: string, bytes: Uint8Array): string | null {
  const ext = extensionOf(name);
  const media = classifyAttachmentExt(ext);
  let extracted: string | null = null;

  if (media === 'office') {
    extracted = readOfficeText(ext, bytes);
  } else if (media === 'text') {
    extracted = containsNullByte(bytes) ? null : decodeUtf8(bytes);
  }

  if (extracted === null || extracted.trim().length === 0) return null;
  return extracted.length > MAX_TEXT_UNITS ? extracted.slice(0, MAX_TEXT_UNITS) : extracted;
}
