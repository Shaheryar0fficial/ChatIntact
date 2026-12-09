/** Turning Gemini's turns into the shared Conversation shape. */
import type {
  Attachment as ChatFile,
  Block,
  Conversation,
  Message,
} from '../../model/conversation';
import { fileLinks } from './files';
import type { GeminiFile, RawTurn } from './shapes';

/** Strips Gemini's citation and file markers and tidies the blank lines. */
export function cleanAnswer(markdown: string): string {
  let text = markdown.replace(/\s?\[cite(?::[\d,\s]+|_start|_end)\]/g, '');
  text = text.replace(/^[ \t]*\[file-tag:[^\n]*\][ \t]*(?:\r?\n|$)/gm, '');
  text = text.replace(
    /^[ \t]*http:\/\/googleusercontent\.com\/[A-Za-z_]+_content\/\d+(?:_\d+)?[ \t]*(?:\r?\n|$)/gm,
    '',
  );
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

/** One file of a message, with the links Google needs for the right account. */
export function toAttachment(
  file: GeminiFile,
  id: string,
  origin: ChatFile['origin'],
  authUser: number,
): ChatFile {
  const isImage = file.kind === 1 || (file.mime?.startsWith('image/') ?? false);
  const attachment: ChatFile = { id, name: file.name, origin, source: null };
  if (file.mime !== undefined) attachment.mime = file.mime;
  if (file.size !== undefined && !isImage) attachment.size = file.size;

  const links = file.url !== undefined ? fileLinks(file.url, authUser) : null;
  if (links === null) {
    attachment.source = null;
    attachment.note = 'unavailable';
    return attachment;
  }

  const rejectHtml = !(file.mime?.toLowerCase().startsWith('text/html') ?? false);
  attachment.source = {
    kind: 'url',
    url: links.url,
    ...(links.fallbacks.length ? { fallbacks: links.fallbacks } : {}),
    ...(rejectHtml ? { rejectHtml: true } : {}),
    ...(file.size !== undefined && !isImage ? { expectedSize: file.size } : {}),
  };
  return attachment;
}

/** The details of a chat that the turns themselves do not carry. */
export interface ConversationMeta {
  id: string;
  title: string;
  updatedAt: string | null;
  url: string;
  gem?: string;
  incomplete?: true;
  authUser?: number;
}

function newestModel(turns: readonly RawTurn[]): string | undefined {
  let model: string | undefined;
  for (const turn of turns) if (turn.model !== undefined) model = turn.model;
  return model;
}

/** Oldest turn first; unreadable turns become a single assistant message. */
export function toConversation(turns: readonly RawTurn[], meta: ConversationMeta): Conversation {
  const authUser = meta.authUser ?? 0;
  const messages: Message[] = [];

  for (const turn of turns) {
    if (turn.unreadable) {
      messages.push({
        id: turn.responseId,
        role: 'assistant',
        createdAt: turn.createdAt,
        blocks: [{ type: 'unreadable', kind: 'a turn in a format not known yet' }],
        attachments: [],
      });
      continue;
    }

    const userBlocks: Block[] = turn.prompt.trim() ? [{ type: 'text', markdown: turn.prompt }] : [];
    messages.push({
      id: `${turn.responseId}:user`,
      role: 'user',
      createdAt: turn.createdAt,
      blocks: userBlocks,
      attachments: turn.uploads.map((file, index) =>
        toAttachment(file, `${turn.responseId}:upload:${index}`, 'user-upload', authUser),
      ),
    });

    const answer = cleanAnswer(turn.answer);
    messages.push({
      id: turn.responseId,
      role: 'assistant',
      createdAt: turn.createdAt,
      blocks: answer ? [{ type: 'text', markdown: answer }] : [],
      attachments: turn.generated.map((file, index) =>
        toAttachment(file, `${turn.responseId}:image:${index}`, 'image', authUser),
      ),
    });
  }

  let createdAt: string | null = null;
  for (const turn of turns) {
    if (turn.createdAt !== null) {
      createdAt = turn.createdAt;
      break;
    }
  }

  let updatedAt = meta.updatedAt;
  if (updatedAt === null) {
    for (const turn of turns) if (turn.createdAt !== null) updatedAt = turn.createdAt;
  }

  const conversation: Conversation = {
    id: meta.id,
    platform: 'gemini',
    title: meta.title,
    createdAt,
    updatedAt,
    url: meta.url,
    messages,
    branches: [],
  };
  if (meta.gem !== undefined) conversation.project = meta.gem;
  const model = newestModel(turns);
  if (model !== undefined) conversation.model = model;
  if (meta.incomplete) conversation.incomplete = true;
  return conversation;
}
