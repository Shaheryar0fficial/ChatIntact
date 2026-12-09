import type { Attachment, Block, Conversation, Message } from '../../model/conversation';

/**
 * Google AI Studio's answer to `ResolveDriveResource`: the chat as nested arrays
 * (protobuf as JSON, each field at its number minus one). The places below were
 * read from the live app (December 2026):
 *
 * - `d[0][0]` `prompts/<id>`; `d[0][3]` run settings (`[0]` temperature,
 *   `[2]` model, `[4]` top-P, `[6]` max output tokens); `d[0][4]` metadata
 *   (`[0]` title, `[4][0]` last change as `[seconds, nanos]`); `d[0][12]` system
 *   instructions; `d[0][13]` `[chunks, unsent input]`.
 * - A chunk: `[0]` text, `[1]` a Google Drive file `[id]`, `[8]` role,
 *   `[12]` an image inside the chat `[mime, base64]`, `[15]` grounding
 *   `[segments, queries, [[n, url, title]]]`, `[16]` finish reason, `[18]` tokens,
 *   `[19]` 1 for thinking, `[28]` error, `[29]` parts `[null, text, …, [12] thought]`,
 *   `[32]` time `[seconds, nanos]`, `[33]` citations `[[null, url]]`.
 */

type Raw = unknown[];

const arr = (value: unknown): Raw | null => (Array.isArray(value) ? value : null);
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const at = (value: unknown, ...path: number[]): unknown => {
  let v = value;
  for (const i of path) {
    const a = arr(v);
    if (!a) return undefined;
    v = a[i];
  }
  return v;
};

/** `[seconds, nanos]` (seconds as a string) → ISO 8601. */
export function timeOf(value: unknown): string | null {
  const seconds = Number(at(value, 0));
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const nanos = Number(at(value, 1)) || 0;
  return new Date(seconds * 1000 + Math.floor(nanos / 1e6)).toISOString();
}

/** All the text strings inside a value, in order (system instructions). */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return value ? [value] : [];
  return arr(value)?.flatMap(strings) ?? [];
}

export interface AiStudioMeta {
  id: string;
  url: string;
  /** Google account of the page: 1 for `/u/1/…`. */
  authUser: number;
}

/** The prompt id in the answer, or null when it is not a chat. */
export function promptIdOf(data: unknown): string | null {
  const name = str(at(data, 0, 0));
  return name.startsWith('prompts/') ? name.slice('prompts/'.length) : null;
}

/** A file in the user's Google Drive, downloaded with their cookies. */
export function driveLinks(id: string, authUser: number): { url: string; fallbacks: string[] } {
  const q = `id=${encodeURIComponent(id)}&export=download${authUser ? `&authuser=${authUser}` : ''}`;
  return {
    url: `https://drive.usercontent.google.com/download?${q}`,
    fallbacks: [`https://drive.google.com/uc?${q}`],
  };
}

const EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
};

function chunkAttachments(chunk: Raw, id: string, authUser: number, n: () => number): Attachment[] {
  const out: Attachment[] = [];
  const driveId = str(at(chunk, 1, 0));
  if (driveId) {
    const links = driveLinks(driveId, authUser);
    out.push({
      id: `${id}:drive`,
      name: `Drive file ${n()}`,
      origin: 'user-upload',
      source: { kind: 'url', url: links.url, fallbacks: links.fallbacks, rejectHtml: true },
    });
  }
  const mime = str(at(chunk, 12, 0));
  const data = str(at(chunk, 12, 1));
  if (data) {
    const type = mime || 'application/octet-stream';
    out.push({
      id: `${id}:inline`,
      name: `image ${n()}.${EXTENSION[type] ?? 'bin'}`,
      mime: type,
      origin: 'user-upload',
      // The image is inside the chat itself: no download, no account needed.
      source: { kind: 'url', url: `data:${type};base64,${data}` },
    });
  }
  return out;
}

function chunkBlocks(chunk: Raw): Block[] {
  const thought = at(chunk, 19) === 1;
  const parts = arr(at(chunk, 29)) ?? [];
  const text =
    str(at(chunk, 0)) ||
    parts
      .map((p) => str(at(p, 1)))
      .join('')
      .trim();
  const blocks: Block[] = [];
  if (thought) {
    if (text.trim()) blocks.push({ type: 'thinking', markdown: text.trim() });
    return blocks;
  }
  if (text.trim()) blocks.push({ type: 'text', markdown: text.trim() });
  const grounding = at(chunk, 15);
  const queries = (arr(at(grounding, 1)) ?? []).map(str).filter(Boolean);
  const results = (arr(at(grounding, 2)) ?? [])
    .map((s) => ({ url: str(at(s, 1)), title: str(at(s, 2)) || str(at(s, 1)) }))
    .filter((r) => r.url);
  for (const c of arr(at(chunk, 33)) ?? []) {
    const url = str(at(c, 1));
    if (url && !results.some((r) => r.url === url)) results.push({ url, title: url });
  }
  if (queries.length || results.length) {
    blocks.push({ type: 'web-search', query: queries.join('; '), results });
  }
  const error = str(at(chunk, 28));
  if (error) blocks.push({ type: 'text', markdown: `> **Error:** ${error}` });
  return blocks;
}

/** The chat in the shared model. Chunks in a row from one side are one message. */
export function toConversation(data: unknown, meta: AiStudioMeta): Conversation {
  const prompt = at(data, 0);
  const chunks = (arr(at(prompt, 13, 0)) ?? []).filter((c): c is Raw => Array.isArray(c));
  const messages: Message[] = [];
  let files = 0;
  const n = () => ++files;
  chunks.forEach((chunk, i) => {
    const role = str(chunk[8]) === 'user' ? 'user' : 'assistant';
    const id = `${meta.id}:${i}`;
    const blocks = chunkBlocks(chunk);
    const attachments = chunkAttachments(chunk, id, meta.authUser, n);
    const createdAt = timeOf(chunk[32]);
    const last = messages.at(-1);
    if (last && last.role === role) {
      last.blocks.push(...blocks);
      last.attachments.push(...attachments);
      last.createdAt ??= createdAt;
    } else {
      messages.push({ id, role, createdAt, blocks, attachments });
    }
    if (str(chunk[28])) messages.at(-1)!.incomplete = true;
  });

  const system = strings(at(prompt, 12)).join('\n').trim();
  const firstUser = messages.find((m) => m.role === 'user');
  if (system && firstUser) {
    firstUser.blocks.unshift({ type: 'text', markdown: `**System instructions:**\n\n${system}` });
  }

  const model = str(at(prompt, 3, 2)).replace(/^models\//, '');
  const times = messages.map((m) => m.createdAt).filter((t): t is string => !!t);
  return {
    id: meta.id,
    platform: 'aistudio',
    title: str(at(prompt, 4, 0)),
    createdAt: times[0] ?? null,
    updatedAt: timeOf(at(prompt, 4, 4, 0)) ?? times.at(-1) ?? null,
    url: meta.url,
    ...(model ? { model } : {}),
    messages,
    branches: [],
  };
}
