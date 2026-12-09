import { localDateTime } from '../util/dates';

/**
 * A Google AI Studio chat file (what "Save to Drive" keeps, and what people
 * upload into Gemini or another AI): JSON with `runSettings`,
 * `systemInstruction` and `chunkedPrompt.chunks`. An AI reading the JSON wastes
 * most of its tokens on signatures and settings, and an image inside it is
 * base64 text. The readable copy is the chat as Markdown, with those images as
 * files next to it.
 */

interface Part {
  text?: string;
  thought?: boolean;
}

interface Media {
  id?: string;
}

interface Inline {
  mimeType?: string;
  data?: string;
}

interface Chunk {
  role?: string;
  text?: string;
  parts?: Part[];
  isThought?: boolean;
  createTime?: string;
  errorMessage?: string;
  driveImage?: Media;
  driveVideo?: Media;
  driveAudio?: Media;
  driveDocument?: Media;
  youtubeVideo?: Media;
  inlineImage?: Inline;
  inlineData?: Inline;
  grounding?: { groundingSources?: { title?: string; uri?: string }[] };
  citations?: { uri?: string }[];
  branchChildren?: { promptId?: string; displayName?: string }[];
}

export interface AiStudioPrompt {
  runSettings?: Record<string, unknown>;
  systemInstruction?: { text?: string; parts?: Part[] };
  chunkedPrompt: { chunks: Chunk[]; pendingInputs?: Chunk[] };
}

/** An image that was inside the file, saved next to the readable copy. */
export interface PromptImage {
  /** File name, e.g. `chat - image 1.png`. */
  name: string;
  mime: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** The file's JSON when it is an AI Studio chat; null for anything else. */
export function parseAiStudioPrompt(text: string): AiStudioPrompt | null {
  if (!text.trimStart().startsWith('{') || !text.includes('"chunkedPrompt"')) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const chunked = (value as { chunkedPrompt?: unknown }).chunkedPrompt;
  if (typeof chunked !== 'object' || chunked === null) return null;
  if (!Array.isArray((chunked as { chunks?: unknown }).chunks)) return null;
  return value as AiStudioPrompt;
}

const IMAGE_EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

function extensionOf(mime: string): string {
  return IMAGE_EXTENSION[mime] ?? (/^[a-z]+\/([a-z0-9]+)$/.exec(mime)?.[1] || 'bin');
}

function decodeBase64(data: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(data.replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function textOf(chunk: { text?: string; parts?: Part[] }): string {
  if (typeof chunk.text === 'string') return chunk.text;
  return (chunk.parts ?? []).map((p) => p.text ?? '').join('');
}

function quote(text: string): string {
  return text
    .trim()
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

function linkTarget(link: string): string {
  return /[\s()<>]/.test(link) ? `<${link}>` : link;
}

/** Settings worth knowing when reading the chat; the rest are left out. */
function settingsLine(settings: Record<string, unknown>): string {
  const out: string[] = [];
  const num = (key: string, label: string) => {
    if (typeof settings[key] === 'number') out.push(`${label} ${String(settings[key])}`);
  };
  num('temperature', 'temperature');
  num('topP', 'top-P');
  num('maxOutputTokens', 'max output tokens');
  if (typeof settings.thinkingLevel === 'string') {
    out.push(`thinking ${settings.thinkingLevel.replace(/^THINKING_/, '').toLowerCase()}`);
  } else num('thinkingBudget', 'thinking budget');
  const tools: [string, string][] = [
    ['googleSearch', 'Google Search'],
    ['enableSearchAsATool', 'Google Search'],
    ['enableCodeExecution', 'code execution'],
    ['enableBrowseAsATool', 'URL context'],
    ['enableGoogleMaps', 'Google Maps'],
    ['enableImageSearch', 'image search'],
  ];
  const on = new Set<string>();
  for (const [key, label] of tools) {
    const value = settings[key];
    if (value === true || (typeof value === 'object' && value !== null)) on.add(label);
  }
  if (on.size) out.push(`tools: ${[...on].join(', ')}`);
  return out.join(', ');
}

/** What a chunk holds besides text: files from Drive, YouTube, images inside the file. */
function mediaLines(chunk: Chunk, saveImage: (inline: Inline) => string | null): string[] {
  const lines: string[] = [];
  const drive = (media: Media | undefined, kind: string) => {
    if (media?.id) {
      lines.push(
        `- ${kind} from Google Drive: https://drive.google.com/file/d/${media.id}/view (not inside this file)`,
      );
    }
  };
  drive(chunk.driveImage, 'Image');
  drive(chunk.driveVideo, 'Video');
  drive(chunk.driveAudio, 'Audio');
  drive(chunk.driveDocument, 'Document');
  if (chunk.youtubeVideo?.id) {
    lines.push(`- YouTube video: https://www.youtube.com/watch?v=${chunk.youtubeVideo.id}`);
  }
  for (const inline of [chunk.inlineImage, chunk.inlineData]) {
    if (!inline?.data) continue;
    const name = saveImage(inline);
    lines.push(
      name
        ? `- ${inline.mimeType?.startsWith('image/') ? 'Image' : 'File'}: [${name}](${linkTarget(name)})`
        : `- A file inside the original (${inline.mimeType ?? 'unknown type'}) that could not be read`,
    );
  }
  return lines;
}

function sourcesOf(chunk: Chunk): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of chunk.grounding?.groundingSources ?? []) {
    if (!s.uri || seen.has(s.uri)) continue;
    seen.add(s.uri);
    out.push(`- [${(s.title || s.uri).replace(/[[\]]/g, '')}](${s.uri})`);
  }
  for (const c of chunk.citations ?? []) {
    if (!c.uri || seen.has(c.uri)) continue;
    seen.add(c.uri);
    out.push(`- ${c.uri}`);
  }
  return out;
}

export interface ReadablePrompt {
  markdown: string;
  images: PromptImage[];
}

/**
 * The chat as Markdown, oldest message first. `name` is the original file's
 * name; `stem` starts the names of the images saved next to the copy.
 */
export function renderAiStudioPrompt(
  prompt: AiStudioPrompt,
  { name, stem, timeZone }: { name: string; stem: string; timeZone?: string },
): ReadablePrompt {
  const images: PromptImage[] = [];
  const saveImage = (inline: Inline): string | null => {
    const bytes = inline.data ? decodeBase64(inline.data) : null;
    if (!bytes) return null;
    const mime = inline.mimeType ?? 'application/octet-stream';
    const file = `${stem} - image ${images.length + 1}.${extensionOf(mime)}`;
    images.push({ name: file, mime, bytes });
    return file;
  };
  const when = (value: string | undefined) => {
    if (!value) return '';
    try {
      return localDateTime(value, timeZone);
    } catch {
      return '';
    }
  };

  const chunks = prompt.chunkedPrompt.chunks.filter((c) => typeof c === 'object' && c !== null);
  // Chunks in a row from the same side are one message: an image and its text,
  // or the model's thinking and its answer.
  const groups: Chunk[][] = [];
  for (const chunk of chunks) {
    const last = groups.at(-1);
    if (last && last[0]!.role === chunk.role) last.push(chunk);
    else groups.push([chunk]);
  }

  const settings = prompt.runSettings ?? {};
  const model = typeof settings.model === 'string' ? settings.model.replace(/^models\//, '') : '';
  const prompts = groups.filter((g) => g[0]!.role === 'user').length;
  const answers = groups.length - prompts;
  const times = chunks.map((c) => c.createTime).filter((t): t is string => !!t);
  const setLine = settingsLine(settings);

  const out: string[] = [
    `# ${name}`,
    '',
    `A readable copy of a Google AI Studio chat file, \`${name}\`, made by ChatIntact. The original file is next to it, unchanged.`,
    '',
    '| | |',
    '|---|---|',
    ...(model ? [`| Model | ${model} |`] : []),
    ...(setLine ? [`| Settings | ${setLine} |`] : []),
    `| Messages | ${prompts} prompts, ${answers} answers |`,
    ...(times.length
      ? [`| Started | ${when(times[0])} |`, `| Last message | ${when(times.at(-1))} |`]
      : []),
  ];

  const system = prompt.systemInstruction ? textOf(prompt.systemInstruction).trim() : '';
  if (system) out.push('', '## System instructions', '', system);

  let p = 0;
  let a = 0;
  for (const group of groups) {
    const user = group[0]!.role === 'user';
    const time = when(group.find((c) => c.createTime)?.createTime);
    const heading = user ? `Prompt ${++p}` : `Answer ${++a}`;
    out.push('', `## ${heading}${time ? ` · ${time}` : ''}`);
    for (const chunk of group) {
      const thought =
        chunk.isThought || (chunk.parts?.length && chunk.parts.every((x) => x.thought));
      const text = textOf(chunk).trim();
      if (thought) {
        if (text) out.push('', '**Thinking:**', '', quote(text));
        continue;
      }
      const media = mediaLines(chunk, saveImage);
      if (media.length) out.push('', ...media);
      if (text) out.push('', text);
      if (chunk.errorMessage) out.push('', `> **Error:** ${chunk.errorMessage}`);
      const sources = sourcesOf(chunk);
      if (sources.length) out.push('', '**Sources:**', '', ...sources);
      const branches = (chunk.branchChildren ?? []).filter((b) => b.promptId);
      if (branches.length) {
        out.push(
          '',
          '**Branches started from here:**',
          '',
          ...branches.map(
            (b) =>
              `- ${b.displayName || 'Branch'}: https://aistudio.google.com/prompts/${b.promptId}`,
          ),
        );
      }
    }
  }

  const draft = (prompt.chunkedPrompt.pendingInputs ?? [])
    .map((c) => textOf(c).trim())
    .filter(Boolean);
  if (draft.length) out.push('', '## Typed but not sent', '', ...draft);

  out.push('');
  return { markdown: out.join('\n'), images };
}
