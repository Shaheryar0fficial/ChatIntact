/** ChatGPT keeps a chat as a tree of nodes; this reads paths and tips out of it. */
import type { ChatgptConversation, ChatgptMessage, ChatgptNode } from './wire';

const HIDDEN_CONTENT = new Set(['user_editable_context', 'model_editable_context']);

/** Whether a message belongs in the saved chat. */
function isShown(message: ChatgptMessage | null): message is ChatgptMessage {
  return (
    message !== null &&
    message.author.role !== 'system' &&
    !HIDDEN_CONTENT.has(message.content.content_type) &&
    !message.metadata.hidden
  );
}

export class ChatTree {
  private readonly nodes: Map<string, ChatgptNode>;

  constructor(private readonly chat: ChatgptConversation) {
    this.nodes = new Map(Object.entries(chat.mapping));
  }

  keys(): string[] {
    return [...this.nodes.keys()];
  }

  nodeAt(key: string): ChatgptNode | undefined {
    return this.nodes.get(key);
  }

  /** The shown messages from the root down to `key`; a loop in the parents ends the walk. */
  pathTo(key: string): ChatgptMessage[] {
    const messages: ChatgptMessage[] = [];
    const seen = new Set<string>();
    let at: string | null = key;
    while (at) {
      const node = this.nodes.get(at);
      if (!node || seen.has(at)) break;
      seen.add(at);
      if (isShown(node.message)) messages.push(node.message);
      at = node.parent;
    }
    return messages.reverse();
  }

  ageOf(key: string): number {
    return this.nodes.get(key)?.message?.create_time ?? 0;
  }

  /** Nodes with no children. */
  tips(): string[] {
    return this.keys().filter((key) => this.nodes.get(key)!.children.length === 0);
  }

  /** The node the chat was left at, or else its newest tip. */
  current(): string | null {
    const saved = this.chat.current_node;
    if (saved && this.nodes.has(saved)) return saved;
    let newest: string | null = null;
    for (const tip of this.tips()) {
      if (newest === null || this.ageOf(tip) > this.ageOf(newest)) newest = tip;
    }
    return newest;
  }
}

/** A user message stands alone; the other messages after it make up one answer. */
export function groupTurns(path: readonly ChatgptMessage[]): ChatgptMessage[][] {
  const turns: ChatgptMessage[][] = [];
  for (const message of path) {
    const last = turns.at(-1);
    const joins =
      message.author.role !== 'user' && last !== undefined && last[0]!.author.role !== 'user';
    if (joins) last.push(message);
    else turns.push([message]);
  }
  return turns;
}
