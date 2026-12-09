/** A chat as a Markdown note (with a YAML header), optionally Obsidian-flavoured. */
import type { Chat, ChatFile, Piece, Turn } from '../model/chat';
import { minuteStamp, offsetStamp } from '../time/wall-clock';
import { closeFences, escapeLinkText, linkTarget, yaml } from './md-text';

/** Where a message sits among all the branches of a chat. */
export interface Spot {
  branch: number;
  position: number;
}

/** Every word and phrase of a note; see labels.ts for how they are made. */
export interface RenderLabels {
  user: string;
  assistant: string;
  untitled: string;
  thinking: string;
  noResults: string;
  toolError: string;
  attachments: string;
  extractedOnly: string;
  extractedPartial: string;
  rebuiltFromChat: string;
  recompressed: string;
  preview: string;
  otherBranches: string;
  stopped: string;
  incomplete: string;
  myNotes: string;
  keepNotes: string;
  thinkingFor: (seconds: number) => string;
  webSearch: (query: string) => string;
  tools: (count: number) => string;
  attachmentFailed: (reason: string) => string;
  unreadable: (kind: string) => string;
  branch: (number: number, fork: Spot | null) => string;
  selection: (chosen: number, total: number) => string;
}

export interface RenderOptions {
  labels: RenderLabels;
  includeThinking: boolean;
  includeToolCalls: boolean;
  toolCallDetail: 'compact' | 'full';
  includeBranches: boolean;
  exportedAt: Date;
  createdSource: 'platform' | 'first-message' | 'export';
  /** Attachment id → where the saved file is, relative to the note. */
  attachmentPaths?: ReadonlyMap<string, string>;
  /** Attachment id → why it could not be saved. */
  attachmentErrors?: ReadonlyMap<string, string>;
  timeZone?: string;
  obsidian?: { wiki: boolean; keepLine: string };
}

/** `> [!type]- title` followed by the body, every line quoted. */
function foldedCallout(type: string, title: string, body: string): string {
  const quoted = body
    .trimEnd()
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`));
  return [`> [!${type}]- ${title}`, ...quoted].join('\n');
}

/** A code fence long enough that nothing inside can close it. */
function fenced(text: string, info = ''): string {
  const ticks = text.match(/`+/g) ?? [];
  const bar = '`'.repeat(Math.max(2, ...ticks.map((run) => run.length)) + 1);
  return `${bar}${info}\n${text.trimEnd()}\n${bar}`;
}

class NoteWriter {
  constructor(private readonly options: RenderOptions) {}

  private get labels() {
    return this.options.labels;
  }

  heading(level: number, turn: Turn): string {
    const speaker = turn.role === 'user' ? this.labels.user : this.labels.assistant;
    const when = turn.createdAt ? ` · ${minuteStamp(turn.createdAt, this.options.timeZone)}` : '';
    return `${'#'.repeat(level)} ${speaker}${when}`;
  }

  private toolSummary(calls: Extract<Piece, { type: 'tool-call' }>[]): string {
    const { labels } = this;
    const full = this.options.toolCallDetail === 'full';
    const lines: string[] = [];
    for (const call of calls) {
      const named =
        (full ? `**${call.name}**` : `- **${call.name}**`) +
        (call.label ? `: ${call.label}` : '') +
        (call.isError ? ` (${labels.toolError})` : '');
      lines.push(named);
      if (!full) continue;
      lines.push('');
      if (call.input) lines.push(fenced(call.input, call.inputLanguage ?? 'json'), '');
      if (call.output) lines.push(fenced(call.output), '');
    }
    return foldedCallout('abstract', labels.tools(calls.length), lines.join('\n'));
  }

  private pieces(turn: Turn): string[] {
    const { labels, options } = this;
    const calls = turn.blocks.filter(
      (block): block is Extract<Piece, { type: 'tool-call' }> => block.type === 'tool-call',
    );
    const out: string[] = [];
    let summarised = false;
    for (const block of turn.blocks) {
      switch (block.type) {
        case 'text':
          out.push(closeFences(block.markdown.trimEnd()));
          break;
        case 'thinking':
          if (options.includeThinking) {
            const title = block.seconds ? labels.thinkingFor(block.seconds) : labels.thinking;
            out.push(foldedCallout('note', title, block.markdown));
          }
          break;
        case 'web-search':
          if (options.includeToolCalls) {
            const found = block.results.map((r) => `- [${escapeLinkText(r.title)}](${r.url})`);
            const body = found.length > 0 ? found.join('\n') : labels.noResults;
            out.push(foldedCallout('info', labels.webSearch(block.query), body));
          }
          break;
        case 'unreadable':
          out.push(`> ⚠️ ${labels.unreadable(block.kind)}`);
          break;
        case 'tool-call':
          if (options.includeToolCalls && !summarised) {
            summarised = true;
            out.push(this.toolSummary(calls));
          }
          break;
      }
    }
    return out;
  }

  private attachmentLine(file: ChatFile): string {
    const { labels, options } = this;
    const suffixes: Partial<Record<NonNullable<ChatFile['note']>, string>> = {
      'extracted-text-only': labels.extractedOnly,
      'extracted-text-partial': labels.extractedPartial,
      'rebuilt-from-chat': labels.rebuiltFromChat,
      recompressed: labels.recompressed,
      preview: labels.preview,
    };
    const remark = file.note && suffixes[file.note] ? ` (${suffixes[file.note]})` : '';
    const path = options.attachmentPaths?.get(file.id);
    if (path) {
      const name = path.slice(path.lastIndexOf('/') + 1);
      const picture = !!options.obsidian && /\.(?:png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(path);
      let link: string;
      if (options.obsidian?.wiki) link = picture ? `![[${path}]]` : `[[${path}|${name}]]`;
      else link = `${picture ? '!' : ''}[${escapeLinkText(name)}](${linkTarget(path)})`;
      return `- ${link}${remark}`;
    }
    const failure = options.attachmentErrors?.get(file.id);
    if (failure) return `- ⚠️ ${file.name} — ${labels.attachmentFailed(failure)}`;
    return `- ${file.name}${remark}`;
  }

  message(level: number, turn: Turn): string {
    const parts = [this.heading(level, turn), ...this.pieces(turn)];
    if (turn.incomplete) parts.push(`*${this.labels.stopped}*`);
    if (turn.attachments.length > 0) {
      const lines = turn.attachments.map((file) => this.attachmentLine(file));
      parts.push(`**${this.labels.attachments}:**\n${lines.join('\n')}`);
    }
    return parts.join('\n\n');
  }

  /** The `## Other branches` part: a map of where each message is, then each branch. */
  branches(chat: Chat): string[] {
    const where = new Map<string, Spot>();
    chat.messages.forEach((turn, index) => where.set(turn.id, { branch: 1, position: index + 1 }));
    const sections = [`## ${this.labels.otherBranches}`];
    chat.branches.forEach((fork, index) => {
      const number = index + 2;
      const anchor = fork.forkAfterMessageId ? where.get(fork.forkAfterMessageId) : undefined;
      const base = anchor ? anchor.position : 0;
      fork.messages.forEach((turn, at) =>
        where.set(turn.id, { branch: number, position: base + at + 1 }),
      );
      sections.push(
        `### ${this.labels.branch(number, anchor ?? null)}`,
        ...fork.messages.map((turn) => this.message(4, turn)),
      );
    });
    return sections;
  }
}

function frontMatter(chat: Chat, options: RenderOptions): string {
  const { timeZone } = options;
  const exported = offsetStamp(options.exportedAt, timeZone);
  const stamp = (when: string | null | undefined) => (when ? offsetStamp(when, timeZone) : 'null');
  const created = options.createdSource === 'export' ? exported : stamp(chat.createdAt);
  const attachments = chat.messages.reduce((sum, turn) => sum + turn.attachments.length, 0);
  const fields: [string, string | number][] = [
    ['title', yaml(chat.title || options.labels.untitled)],
    ['platform', chat.platform],
    ['conversation_id', yaml(chat.id)],
    ['url', yaml(chat.url)],
    ['created', created],
    ['updated', stamp(chat.updatedAt)],
    ['created_source', options.createdSource],
    ['exported', exported],
    ['model', yaml(chat.model)],
    ['project', yaml(chat.project)],
    ['message_count', chat.messages.length],
  ];
  if (chat.selection) fields.push(['chosen_from', chat.selection.total]);
  fields.push(['attachments', attachments], ['tags', `[ai-chat, ${chat.platform}]`]);
  return ['---', ...fields.map(([key, value]) => `${key}: ${value}`), '---'].join('\n');
}

/** The whole note for one chat. */
export function renderMarkdown(chat: Chat, options: RenderOptions): string {
  const writer = new NoteWriter(options);
  const { labels } = options;
  const sections = [frontMatter(chat, options), `# ${chat.title || labels.untitled}`];
  if (chat.selection) {
    sections.push(`*${labels.selection(chat.messages.length, chat.selection.total)}*`);
  }
  if (chat.incomplete) sections.push(`> ⚠️ ${labels.incomplete}`);
  sections.push(...chat.messages.map((turn) => writer.message(2, turn)));
  if (options.includeBranches && chat.branches.length > 0) sections.push(...writer.branches(chat));
  if (options.obsidian) sections.push(`## ${labels.myNotes}`, options.obsidian.keepLine);
  return `${sections.join('\n\n')}\n`;
}
