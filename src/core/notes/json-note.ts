/** A chat as a JSON document other tools can read. */
import type { Chat, ChatFile, Fork, Piece, Turn } from '../model/chat';

export const JSON_FORMAT = 'chatintact/conversation@1';

export interface JsonOptions {
  includeThinking: boolean;
  includeToolCalls: boolean;
  includeBranches: boolean;
  exportedAt: Date;
  attachmentPaths?: ReadonlyMap<string, string>;
  attachmentErrors?: ReadonlyMap<string, string>;
}

/** Which switch each optional kind of block depends on; other kinds are always kept. */
const SWITCH_FOR: Partial<Record<Piece['type'], 'includeThinking' | 'includeToolCalls'>> = {
  thinking: 'includeThinking',
  'tool-call': 'includeToolCalls',
  'web-search': 'includeToolCalls',
};

/*
 * The documents below leave a key as `undefined` when it has nothing to say:
 * JSON.stringify skips such keys, so the key order stays fixed without any branching.
 */
const nonEmpty = (text: string | undefined): string | undefined => text || undefined;

class JsonWriter {
  constructor(private readonly options: JsonOptions) {}

  private file(file: ChatFile) {
    const { attachmentPaths, attachmentErrors } = this.options;
    return {
      name: file.name,
      mime: nonEmpty(file.mime),
      size: file.size,
      origin: file.origin,
      note: nonEmpty(file.note),
      path: nonEmpty(attachmentPaths?.get(file.id)),
      error: nonEmpty(attachmentErrors?.get(file.id)),
    };
  }

  private turn(turn: Turn) {
    const kept = turn.blocks.filter((block) => {
      const needs = SWITCH_FOR[block.type];
      return needs === undefined || this.options[needs];
    });
    return {
      id: turn.id,
      role: turn.role,
      createdAt: turn.createdAt,
      blocks: kept,
      attachments: turn.attachments.map((file) => this.file(file)),
    };
  }

  private fork(fork: Fork) {
    return {
      forkAfterMessageId: fork.forkAfterMessageId,
      messages: fork.messages.map((turn) => this.turn(turn)),
    };
  }

  document(chat: Chat) {
    return {
      format: JSON_FORMAT,
      exportedAt: this.options.exportedAt.toISOString(),
      conversation: {
        id: chat.id,
        platform: chat.platform,
        title: chat.title,
        url: chat.url,
        createdAt: chat.createdAt,
        updatedAt: chat.updatedAt,
        model: nonEmpty(chat.model),
        project: nonEmpty(chat.project),
        archived: chat.archived ? true : undefined,
        chosenFrom: chat.selection === undefined ? undefined : chat.selection.total,
        messages: chat.messages.map((turn) => this.turn(turn)),
        branches: this.options.includeBranches ? chat.branches.map((fork) => this.fork(fork)) : [],
      },
    };
  }
}

/** The chat as pretty-printed JSON ending in a line break. */
export function renderJson(chat: Chat, options: JsonOptions): string {
  return JSON.stringify(new JsonWriter(options).document(chat), null, 2) + '\n';
}
