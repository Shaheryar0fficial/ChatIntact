/** Turning a ChatGPT conversation (a tree of nodes) into the shared chat model. */
import type { Branch, Conversation, ConversationOptions, Message } from '../../model/conversation';
import { FileLedger } from './attachments';
import { TextdocReplay } from './canvas';
import type { FileRef } from './downloads';
import { extractedTexts, type ExtractedText } from './extracted';
import { ChatTree, groupTurns } from './tree';
import { assistantMessage, userMessage } from './turns';
import type { ChatgptConversation, ChatgptMessage } from './wire';

export interface NormalizedChat {
  conversation: Conversation;
  /** How to fetch each attachment again, by attachment id. */
  files: Map<string, FileRef>;
  /** Text ChatGPT read out of uploaded files, by attachment id. */
  extracted: Map<string, ExtractedText>;
}

const isoOf = (seconds: number | null): string | null =>
  seconds === null ? null : new Date(seconds * 1000).toISOString();

/** Builds messages from paths of the tree, remembering which ones were already shown. */
class Rebuilder {
  readonly ledgers: FileLedger[] = [];
  readonly shownNodes = new Set<string>();
  readonly shownMessages = new Set<string>();

  constructor(private readonly options: ConversationOptions) {}

  /** The messages of `path` from turn `from` on; canvases replay over the whole path. */
  messagesOf(path: readonly ChatgptMessage[], from: number): Message[] {
    const files = new FileLedger();
    this.ledgers.push(files);
    const ctx = { options: this.options, replay: new TextdocReplay(path), files };
    return groupTurns(path)
      .slice(from)
      .map((turn) =>
        turn[0]!.author.role === 'user' ? userMessage(turn, ctx) : assistantMessage(turn, ctx),
      );
  }

  claim(path: readonly ChatgptMessage[], messages: readonly Message[]): void {
    for (const message of path) this.shownNodes.add(message.id);
    for (const message of messages) this.shownMessages.add(message.id);
  }

  /** The last message before turn `fork` that was already shown, if any. */
  anchorBefore(turns: readonly ChatgptMessage[][], fork: number): string | null {
    const lastIds = turns.slice(0, fork).map((turn) => turn.at(-1)!.id);
    return lastIds.findLast((id) => this.shownMessages.has(id)) ?? null;
  }

  /** The attachment refs of every build, a later build winning on equal ids. */
  allRefs(): Map<string, FileRef> {
    return new Map(this.ledgers.flatMap((ledger) => [...ledger.refs]));
  }
}

/** The branch a tip starts, from the first turn nobody has shown yet. */
function branchOf(tree: ChatTree, tip: string, rebuilder: Rebuilder): Branch | null {
  const path = tree.pathTo(tip);
  const turns = groupTurns(path);
  const fork = turns.findIndex((turn) => turn.some((m) => !rebuilder.shownNodes.has(m.id)));
  if (fork < 0) return null;

  const forkAfterMessageId = rebuilder.anchorBefore(turns, fork);
  const messages = rebuilder.messagesOf(path, fork);
  rebuilder.claim(path, messages);
  return messages.length ? { forkAfterMessageId, messages } : null;
}

export function normalizeConversation(
  chat: ChatgptConversation,
  url: string,
  options: ConversationOptions,
): NormalizedChat {
  const tree = new ChatTree(chat);
  const rebuilder = new Rebuilder(options);

  const current = tree.current();
  const mainPath = current === null ? [] : tree.pathTo(current);
  const messages = rebuilder.messagesOf(mainPath, 0);
  rebuilder.claim(mainPath, messages);

  const others = tree
    .tips()
    .filter((tip) => tip !== current && !rebuilder.shownNodes.has(tip))
    .sort((a, b) => tree.ageOf(a) - tree.ageOf(b));
  const branches = others.flatMap((tip) => branchOf(tree, tip, rebuilder) ?? []);

  const slugs = mainPath
    .filter((message) => message.author.role === 'assistant')
    .map((message) => message.metadata.model_slug)
    .filter((slug): slug is string => !!slug);
  const model = slugs.at(-1);

  return {
    conversation: {
      id: chat.conversation_id,
      platform: 'chatgpt',
      title: chat.title ?? '',
      createdAt: isoOf(chat.create_time),
      updatedAt: isoOf(chat.update_time),
      url,
      messages,
      branches,
      ...(model === undefined ? {} : { model }),
    },
    files: rebuilder.allRefs(),
    extracted: extractedTexts(tree),
  };
}
