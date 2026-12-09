/** One turn of a chat as one model message: the user's, or the model's whole answer. */
import type { Attachment, Block, Message, ConversationOptions } from '../../model/conversation';
import type { FileLedger } from './attachments';
import type { TextdocReplay } from './canvas';
import { canvasFileName, canvasTitle, writingBlockText } from './canvas';
import { cleanAnswer, sandboxPaths, type CitedPage } from './clean';
import { imagePartsOf, type ChatgptMessage } from './wire';

const isoOf = (seconds: number | null): string | null =>
  seconds === null ? null : new Date(seconds * 1000).toISOString();

/** The plain text of a message's parts. */
const partsText = (message: ChatgptMessage): string =>
  message.content.parts
    .filter((part): part is string => typeof part === 'string')
    .join('\n')
    .trim();

export interface TurnContext {
  options: ConversationOptions;
  replay: TextdocReplay;
  files: FileLedger;
}

export function userMessage(turn: readonly ChatgptMessage[], ctx: TurnContext): Message {
  const message = turn[0]!;
  const attachments: Attachment[] = [];
  ctx.files.addListed(attachments, message, () => 'user-upload');
  ctx.files.addPictures(attachments, message, 'user-upload', (at, ext) => `image-${at + 1}.${ext}`);
  const body = partsText(message);
  return {
    id: message.id,
    role: 'user',
    createdAt: isoOf(message.create_time),
    blocks: body ? [{ type: 'text', markdown: body }] : [],
    attachments,
  };
}

/** What a tool call's input asks a web tool to search for. */
function searchQueries(input: string): string[] {
  try {
    const call = JSON.parse(input) as Record<string, unknown>;
    const asked = call.search_query;
    const listed = asked === undefined ? [] : (asked as { q: unknown }[]).map((item) => item.q);
    if (asked !== undefined && !Array.isArray(asked)) return [];
    return [...listed, call.query].filter((q): q is string => typeof q === 'string');
  } catch {
    return [];
  }
}

function parsesAsJson(input: string): boolean {
  try {
    JSON.parse(input);
    return true;
  } catch {
    return false;
  }
}

/** A call the model made to itself: JSON whose keys all start with `skipped`. */
function isInternalCall(input: string): boolean {
  try {
    const keys = Object.keys(JSON.parse(input) as object);
    return keys.length > 0 && keys.every((key) => key.startsWith('skipped'));
  } catch {
    return false;
  }
}

const isWebTool = (recipient: string): boolean =>
  ['web', 'browser'].some((name) => recipient === name || recipient.startsWith(`${name}.`));

type ToolCallBlock = Extract<Block, { type: 'tool-call' }>;

/** Builds one assistant message from the messages of its turn. */
class AnswerDraft {
  readonly blocks: Block[] = [];
  readonly attachments: Attachment[] = [];
  private readonly sources = new Map<string, CitedPage>();
  private queries: string[] = [];
  private thoughtFor: number | null = null;

  constructor(
    private readonly turn: readonly ChatgptMessage[],
    private readonly ctx: TurnContext,
  ) {
    for (const message of turn) {
      for (const group of message.metadata.search_result_groups) {
        for (const entry of group.entries) {
          if (!entry.ref_id || !entry.url) continue;
          const key = `${entry.ref_id.ref_type}${entry.ref_id.ref_index}`;
          if (!this.sources.has(key)) {
            this.sources.set(key, {
              title: entry.title,
              url: entry.url,
              attribution: entry.attribution,
            });
          }
        }
      }
    }
  }

  build(): Message {
    for (const message of this.turn) this.read(message);
    const firstThinking = this.blocks.find((block) => block.type === 'thinking');
    if (firstThinking && this.thoughtFor !== null) firstThinking.seconds = this.thoughtFor;
    return {
      id: this.turn.at(-1)!.id,
      role: 'assistant',
      createdAt: isoOf(this.turn[0]!.create_time),
      blocks: this.blocks,
      attachments: this.attachments,
    };
  }

  private addThinking(markdown: string): void {
    const last = this.blocks.at(-1);
    if (last?.type === 'thinking') last.markdown += `\n\n${markdown}`;
    else this.blocks.push({ type: 'thinking', markdown });
  }

  private read(message: ChatgptMessage): void {
    if (message.author.role === 'tool') {
      this.readToolOutput(message);
      if (message.metadata.search_result_groups.length > 0) this.queries = [];
      return;
    }
    const type = message.content.content_type;
    const recap = message.metadata.finished_duration_sec;
    if (type === 'reasoning_recap' && recap) this.thoughtFor = recap;
    if (['reasoning_recap', 'tether_browsing_display', 'tether_quote'].includes(type)) return;

    if (type === 'thoughts') {
      const parts = message.content.thoughts
        .map((t) => {
          const heading = t.summary.trim();
          const body = t.content.trim();
          return body ? `**${heading}**\n\n${body}` : heading;
        })
        .filter(Boolean);
      if (parts.length) this.addThinking(parts.join('\n\n'));
      return;
    }

    const input = type === 'code' ? (message.content.text ?? '') : partsText(message);
    const recipient = message.recipient ?? 'all';
    if (recipient !== 'all') {
      this.readCall(message, recipient, input);
      return;
    }

    if (type === 'text' || type === 'multimodal_text') {
      this.readText(message);
      return;
    }
    this.blocks.push({ type: 'unreadable', kind: type || 'unknown' });
  }

  private readCall(message: ChatgptMessage, recipient: string, input: string): void {
    if (isWebTool(recipient)) {
      this.queries.push(...searchQueries(input));
    } else if (recipient.startsWith('canmore.')) {
      this.addCanvas(message);
    } else if (!isInternalCall(input)) {
      const call: ToolCallBlock = { type: 'tool-call', name: recipient };
      if (input) call.input = input;
      if (recipient === 'python') call.inputLanguage = 'python';
      else if (parsesAsJson(input)) call.inputLanguage = 'json';
      this.blocks.push(call);
    }
  }

  private addCanvas(message: ChatgptMessage): void {
    const { replay, options } = this.ctx;
    const made = replay.versionOf(message.id);
    if (!made) return;
    const newest = replay.isNewest(message.id);
    const all = options.artifactVersions === 'all';
    if (!all && !newest) return;
    const numbered = all && !(newest && made.version === 1);
    this.attachments.push({
      id: `${message.id}:canvas`,
      name: canvasFileName(made.title, made.type, numbered ? made.version : null),
      origin: 'artifact',
      source: { kind: 'text', text: made.content, mime: 'text/plain' },
      note: 'rebuilt-from-chat',
    });
  }

  private readText(message: ChatgptMessage): void {
    const raw = partsText(message);
    const markdown = cleanAnswer(raw, {
      sources: this.sources,
      references: message.metadata.content_references,
      writingBlock: (id, variant, inner) => {
        const block = message.metadata.writing_blocks?.[id];
        const content = block ? block.content : inner;
        const name = canvasFileName(
          block?.title ?? canvasTitle(content),
          block?.language ?? variant,
          null,
        );
        this.attachments.push({
          id: `${message.id}:canvas:${id}`,
          name,
          mime: name.endsWith('.md') ? 'text/markdown' : 'text/plain',
          origin: 'artifact',
          source: { kind: 'text', text: content, mime: 'text/plain' },
        });
        return writingBlockText(block, variant, inner);
      },
    });
    if (markdown) this.blocks.push({ type: 'text', markdown });

    for (const path of sandboxPaths(raw)) {
      const name = path.split('/').filter(Boolean).at(-1) ?? 'file';
      const id = `${message.id}:${path}`;
      this.attachments.push({ id, name, origin: 'model-generated', source: null });
      this.ctx.files.refs.set(id, { kind: 'sandbox', messageId: message.id, path });
    }
    this.addImages(message, null);
  }

  private addImages(message: ChatgptMessage, title: string | null): void {
    const base = title?.trim() || 'image';
    this.ctx.files.addPictures(
      this.attachments,
      message,
      'image',
      (at, ext, only) => `${base}${only ? '' : `-${at + 1}`}.${ext}`,
    );
  }

  /** What a tool answered: files, command output, search results, generated pictures. */
  private readToolOutput(message: ChatgptMessage): void {
    this.ctx.files.addListed(this.attachments, message, (mime) =>
      mime.startsWith('image/') ? 'image' : 'model-generated',
    );

    if (message.content.content_type === 'execution_output') {
      const output = message.content.text;
      const call = this.blocks.findLast(
        (block): block is ToolCallBlock => block.type === 'tool-call',
      );
      if (call && call.output === undefined && output) call.output = output;
      return;
    }

    const results = message.metadata.search_result_groups
      .flatMap((group) => group.entries)
      .filter((entry) => entry.url)
      .map((entry) => ({ title: entry.title || entry.url, url: entry.url }));
    if (results.length) {
      this.blocks.push({ type: 'web-search', query: this.queries.join('; '), results });
    }

    const toolName = message.author.name;
    if (imagePartsOf(message.content.parts).length > 0 && toolName) {
      for (const block of this.blocks) {
        if (block.type === 'tool-call' && block.name === toolName) block.name = 'image_gen';
      }
    }
    this.addImages(message, message.metadata.image_gen_title);
  }
}

export function assistantMessage(turn: readonly ChatgptMessage[], ctx: TurnContext): Message {
  return new AnswerDraft(turn, ctx).build();
}
