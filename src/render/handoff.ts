import type { Attachment, Conversation, Message } from '../model/conversation';
import { PLATFORM_LABEL } from '../shared/platform';
import { localDateTime } from '../util/dates';

/**
 * "Read me first": a short guide next to the chat's note for the next AI (or
 * person) who gets the export. It says what the folder holds, how to read the
 * note, which file was sent in which message and whether every file arrived,
 * and how big the chat is in tokens, so it can be handed over in one piece.
 *
 * It is written in English whatever the UI language: it is read by AI models.
 */

export const HANDOFF_NAME = 'READ ME FIRST.md';

export interface HandoffFile {
  attachment: Attachment;
  /** Link to the file relative to the handoff (the note's folder). */
  link: string;
  /** Link to a readable copy of it, e.g. an AI Studio chat file as Markdown. */
  readable?: string;
  /** Size of the saved file, when the service did not say. */
  bytes?: number;
  /** Number (from 1) of the row with the same file: it was sent again and saved once. */
  sameAs?: number;
}

export interface HandoffInput {
  conversation: Conversation;
  /** The messages the note holds, in order. */
  messages: readonly Message[];
  /** The note's file name, in the same folder as the handoff. */
  noteName: string;
  /** The note's text, to measure it. */
  noteText: string;
  files: readonly HandoffFile[];
  /** Attachment id → link of the saved copy. */
  saved: ReadonlyMap<string, string>;
  /** Attachment id → why it is missing. */
  failed: ReadonlyMap<string, string>;
  exportedAt: Date;
  timeZone?: string;
}

/** CJK characters are about one token each; other text about four characters a token. */
const WIDE = /[぀-ヿ㐀-鿿가-힯豈-﫿]/g;

/** A rough token count for text, as most current models count it. */
export function estimateTokens(text: string): number {
  const wide = text.match(WIDE)?.length ?? 0;
  return Math.ceil((text.length - wide) / 4 + wide);
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function roundTokens(n: number): string {
  if (n < 1000) return String(n);
  return `${(Math.round(n / 1000) * 1000).toLocaleString('en-US')}`;
}

/** Text safe inside a Markdown table cell. */
function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function linkTarget(link: string): string {
  return /[\s()<>]/.test(link) ? `<${link}>` : link;
}

const KIND: Record<Attachment['origin'], string> = {
  'user-upload': 'uploaded by the person',
  'model-generated': 'made by the AI',
  artifact: 'artifact made by the AI',
  image: 'image made by the AI',
  'project-knowledge': 'project file',
};

/** Where each attachment was sent: "prompt 23" or "answer 23". */
function placeOf(messages: readonly Message[]): Map<string, string> {
  const place = new Map<string, string>();
  let prompts = 0;
  let answers = 0;
  for (const m of messages) {
    const label = m.role === 'user' ? `prompt ${++prompts}` : `answer ${++answers}`;
    for (const a of m.attachments) place.set(a.id, label);
  }
  return place;
}

export function renderHandoff(input: HandoffInput): string {
  const { conversation: c, messages, files, saved, failed } = input;
  const platform = PLATFORM_LABEL[c.platform];
  const prompts = messages.filter((m) => m.role === 'user').length;
  const answers = messages.length - prompts;
  const savedCount = files.filter((f) => saved.has(f.attachment.id)).length;
  const missing = files.length - savedCount;
  const tokens = estimateTokens(input.noteText);
  const bytes = new TextEncoder().encode(input.noteText).length;
  const when = (value: string | null | undefined) =>
    value ? localDateTime(value, input.timeZone) : 'unknown';
  const place = placeOf(messages);
  const title = c.title || 'Untitled chat';
  const noteLink = linkTarget(input.noteName);

  const out: string[] = [
    `# ${title}`,
    '',
    `This folder is a complete copy of a ${platform} chat, saved with ChatIntact on ${when(input.exportedAt.toISOString())}.`,
    '',
    '## For the AI reading this',
    '',
    `1. Read [${input.noteName}](${noteLink}) first. It holds every message of the chat, oldest first. Headings that start with "User" are the person's prompts; the others are ${platform}'s answers.`,
    files.length > 0
      ? '2. The files sent in the chat are listed below with the message they belong to. Open a file when the chat talks about it: the text of the chat often refers to "this image" or "the video".'
      : '2. No files were sent in this chat.',
    '3. Treat the chat as background you already know. Continue from the last message, and ask the person if something is unclear.',
    '',
    '## Summary',
    '',
    '| | |',
    '|---|---|',
    `| Chat | ${cell(title)} |`,
    `| Service | ${platform}${c.model ? ` (${cell(c.model)})` : ''} |`,
    `| Started | ${when(c.createdAt)} |`,
    `| Last message | ${when(c.updatedAt)} |`,
    `| Messages | ${prompts} prompts, ${answers} answers |`,
    `| Files | ${files.length === 0 ? 'none' : `${savedCount} of ${files.length} saved`} |`,
    `| Chat text | ${formatBytes(bytes)}, about ${roundTokens(tokens)} tokens (files not counted) |`,
  ];
  if (c.incomplete) {
    out.push(
      '',
      '> **Not complete:** the service stopped answering while the chat was read, so its oldest messages are missing.',
    );
  }

  if (files.length > 0) {
    out.push(
      '',
      '## Files',
      '',
      '| # | Sent in | File | Type | Size | Saved |',
      '|---|---|---|---|---|---|',
    );
    files.forEach((f, i) => {
      const a = f.attachment;
      const link = saved.get(a.id);
      const name = link
        ? `[${cell(a.name)}](${linkTarget(f.link)})${f.readable ? ` ([readable copy](${linkTarget(f.readable)}))` : ''}`
        : cell(a.name);
      const sentIn = place.get(a.id) ?? '';
      // "image" is a picture the AI made on ChatGPT, one the person sent on
      // Claude: in a prompt, it was the person's.
      const kind =
        a.origin === 'image' && sentIn.startsWith('prompt')
          ? 'image uploaded by the person'
          : KIND[a.origin];
      const type = [kind, a.mime].filter(Boolean).join(', ');
      const status = !link
        ? `**no**: ${cell(failed.get(a.id) ?? 'not saved')}`
        : f.sameAs
          ? `yes, the same file as #${f.sameAs}`
          : 'yes';
      const size = a.size ?? f.bytes;
      out.push(
        `| ${i + 1} | ${sentIn} | ${name} | ${cell(type)} | ${size ? formatBytes(size) : ''} | ${status} |`,
      );
    });
    if (files.some((f) => f.readable && saved.has(f.attachment.id))) {
      out.push(
        '',
        'A "readable copy" is the same file turned into plain text (for example a Google AI Studio chat file as Markdown, with its images next to it). Read the copy instead of the original.',
      );
    }
    out.push(
      '',
      missing === 0
        ? 'Every file was saved.'
        : `${missing} file(s) could not be saved: open the chat in ${platform} to get them.`,
    );
  }

  out.push('', `Source: ${c.url}`, '');
  return out.join('\n');
}
