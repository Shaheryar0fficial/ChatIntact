/**
 * DeepSeek stores a chat as a tree of messages. This finds the path the user last
 * saw and turns every other limb into a branch.
 */
import type { DeepseekMessage, Session } from './wire';

export interface Limb {
  /** The message the limb grows from, or null when it starts at the top. */
  from: number | null;
  messages: DeepseekMessage[];
}

export interface ChatTree {
  visible: DeepseekMessage[];
  limbs: Limb[];
}

class MessageForest {
  private readonly byId = new Map<number, DeepseekMessage>();
  private readonly parents = new Map<number, number>();

  constructor(messages: readonly DeepseekMessage[]) {
    messages.forEach((m) => this.byId.set(m.message_id, m));
    for (const [id, m] of this.byId) {
      if (m.parent_id !== null && this.byId.has(m.parent_id)) this.parents.set(id, m.parent_id);
    }
  }

  has(id: number): boolean {
    return this.byId.has(id);
  }

  /** Messages nothing replies to, the oldest first. */
  tips(): number[] {
    const replied = new Set(this.parents.values());
    const age = (id: number) => this.byId.get(id)?.inserted_at ?? 0;
    return [...this.byId.keys()]
      .filter((id) => !replied.has(id))
      .sort((a, b) => age(a) - age(b) || a - b);
  }

  /** From `id` up towards the root, ending early at a repeat or when `stopAt` says so. */
  climb(id: number, stopAt: (id: number) => boolean = () => false): number[] {
    const up: number[] = [];
    let at: number | undefined = id;
    while (at !== undefined && !up.includes(at) && !stopAt(at)) {
      up.push(at);
      at = this.parents.get(at);
    }
    return up;
  }

  parentOf(id: number): number | undefined {
    return this.parents.get(id);
  }

  messagesOf(ids: readonly number[]): DeepseekMessage[] {
    return ids.flatMap((id) => this.byId.get(id) ?? []);
  }
}

export function growTree(session: Session, messages: readonly DeepseekMessage[]): ChatTree {
  const forest = new MessageForest(messages);
  const tips = forest.tips();
  const chosen = session.current_message_id;
  const newest = chosen !== null && forest.has(chosen) ? chosen : tips[tips.length - 1];

  const shown = newest === undefined ? [] : forest.climb(newest).reverse();
  const claimed = new Set(shown);

  const limbs: Limb[] = [];
  for (const tip of tips) {
    if (claimed.has(tip)) continue;
    const limb = forest.climb(tip, (id) => claimed.has(id));
    const above = forest.parentOf(limb[limb.length - 1]!);
    limb.forEach((id) => claimed.add(id));
    limbs.push({
      from: above !== undefined && claimed.has(above) && !limb.includes(above) ? above : null,
      messages: forest.messagesOf(limb.reverse()),
    });
  }
  return { visible: forest.messagesOf(shown), limbs };
}

/** The mode a chat ran with: its model, deep thinking, web search. */
export function modeOf(session: Session, visible: readonly DeepseekMessage[]): string | null {
  const answers = visible.filter((m) => m.role === 'ASSISTANT');
  const named = session.model_type && session.model_type !== 'default' ? session.model_type : null;
  const modes = [
    named,
    answers.some((m) => m.thinking_enabled) ? 'DeepThink' : null,
    answers.some((m) => m.search_enabled) ? 'Search' : null,
  ].filter((mode) => mode !== null);
  return modes.length ? modes.join(', ') : null;
}
