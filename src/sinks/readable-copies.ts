import { parseAiStudioPrompt, renderAiStudioPrompt } from '../render/ai-studio-prompt';

/** Larger files are not read again for a copy: a chat file is rarely past a few MB. */
const MAX_BYTES = 64 * 1024 * 1024;

/** `chat.json` → `chat.readable.md`; `chat` → `chat.readable.md`. */
export function readablePath(path: string): string {
  return `${path.replace(/\.json$/i, '')}.readable.md`;
}

export interface ExtraFile {
  path: string;
  blob: Blob;
}

/**
 * Files to write next to a saved file so an AI can read it: for a Google AI
 * Studio chat file, the chat as Markdown (first) and the images it holds. None
 * for any other file. Never throws: the file itself is already saved.
 */
export async function readableCopies(path: string, blob: Blob): Promise<ExtraFile[]> {
  try {
    if (blob.size < 20 || blob.size > MAX_BYTES || /\.(md|html?)$/i.test(path)) return [];
    const head = await blob.slice(0, 64).text();
    if (!head.trimStart().startsWith('{')) return [];
    const prompt = parseAiStudioPrompt(await blob.text());
    if (!prompt) return [];
    const slash = path.lastIndexOf('/');
    const dir = path.slice(0, slash + 1);
    const name = path.slice(slash + 1);
    const stem = name.replace(/\.json$/i, '');
    const { markdown, images } = renderAiStudioPrompt(prompt, { name, stem });
    return [
      { path: readablePath(path), blob: new Blob([markdown], { type: 'text/markdown' }) },
      ...images.map((image) => ({
        path: `${dir}${image.name}`,
        blob: new Blob([image.bytes], { type: image.mime }),
      })),
    ];
  } catch {
    return [];
  }
}
