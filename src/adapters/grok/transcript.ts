/** A Grok Bot's transcript as a list of messages, plus the bot's chat summary. */
import type { Block, ConversationSummary, Message } from '../../model/conversation';
import { asList, asRecord, asText, cardLine } from './thread';
import { grokBotChatId } from './urls';
import type { Agent, TranscriptEntry } from './wire';

/** A timestamp in milliseconds as ISO 8601; null when the bot gave none. */
function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

const priceText = (value: unknown): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';

function offerOf(variants: unknown[]): Record<string, unknown> | null {
  for (const variant of variants) {
    const fields = asRecord(variant);
    if (!fields) continue;
    const offers = asList(fields.offers);
    for (const offer of offers) {
      const found = asRecord(offer);
      if (found) return found;
    }
  }
  return null;
}

function offerDetails(offer: Record<string, unknown>): string[] {
  const price = asRecord(offer.price);
  const amount = price ? [priceText(price.amount), asText(price.currency)].filter((p) => p) : [];
  return [amount.join(' '), asText(offer.seller)];
}

function copyCardBlock(raw: unknown): string {
  const line = asRecord(raw);
  if (!line) return cardLine('', '', []);
  return cardLine(asText(line.title), asText(line.url), [
    priceText(line.price),
    asText(line.seller),
  ]);
}

function productBlocks(item: unknown): Block[] {
  const fields = asRecord(item);
  const card = asRecord(fields?.card) ?? { kind: '', products: [] };
  const lines: string[] = [];
  for (const raw of asList(card.products)) {
    const product = asRecord(raw);
    if (!product) continue;
    const offer = offerOf(asList(product.variants));
    lines.push(
      cardLine(
        asText(product.title),
        offer ? asText(offer.url) : '',
        offer ? offerDetails(offer) : [],
      ),
    );
  }
  if (lines.length) return [{ type: 'text', markdown: lines.join('\n') }];
  const kind = asText(card.kind);
  return kind ? [{ type: 'unreadable', kind: `card ${kind}` }] : [];
}

function cardBlocks(message: Record<string, unknown>): Block[] {
  const copy = asRecord(message.cardCopy);
  const copyCards = asList(copy?.cards)
    .map(asRecord)
    .filter((card): card is Record<string, unknown> => card !== null)
    .map((card) => ({ lines: asList(card.lines) }))
    .filter((card) => card.lines.length > 0);
  if (copyCards.length) {
    return copyCards.map((card) => ({
      type: 'text' as const,
      markdown: card.lines.map(copyCardBlock).join('\n'),
    }));
  }
  return asList(asRecord(message.cards)?.items).flatMap(productBlocks);
}

function widgetBlocks(entry: TranscriptEntry): { blocks: Block[]; answer?: string } {
  const message = asRecord(entry.message) ?? {};
  const widget = asRecord(message.widget);
  if (!widget || !Array.isArray(widget.options)) {
    return { blocks: [{ type: 'unreadable', kind: 'widget' }] };
  }
  const lines: string[] = [];
  for (const raw of widget.options) {
    const option = asRecord(raw);
    const line = `- ${option ? asText(option.label) : ''}`;
    if (line !== '- ') lines.push(line);
  }
  const parts = [asText(widget.prompt).trim(), lines.join('\n')].filter((part) => part);
  const blocks: Block[] = parts.length ? [{ type: 'text', markdown: parts.join('\n\n') }] : [];
  const responded = entry.respondedValue;
  const answer = typeof responded === 'string' && responded.trim() ? responded.trim() : undefined;
  return answer === undefined ? { blocks } : { blocks, answer };
}

function connectorBlocks(message: Record<string, unknown>): Block[] {
  const label = [asText(message.connector), asText(message.variant)].filter((p) => p).join(': ');
  return [{ type: 'tool-call', name: 'connector', label }];
}

function botBlocks(entry: TranscriptEntry): { blocks: Block[]; answer?: string } {
  const message = asRecord(entry.message);
  if (!message) return { blocks: [{ type: 'unreadable', kind: entry.kind }] };
  const type = asText(message.type);
  if (type === 'text') {
    const body = asText(message.content).trim();
    const blocks: Block[] = body ? [{ type: 'text', markdown: body }] : [];
    blocks.push(...cardBlocks(message));
    return { blocks };
  }
  if (type === 'widget') return widgetBlocks(entry);
  if (type === 'connector') return { blocks: connectorBlocks(message) };
  return { blocks: [{ type: 'unreadable', kind: `${entry.kind} ${type}` }] };
}

function eventBlock(entry: TranscriptEntry): Block {
  const event = asRecord(entry.event);
  if (!event) return { type: 'unreadable', kind: entry.kind };
  const type = asText(event.type);
  if (type === 'name-changed') {
    return {
      type: 'tool-call',
      name: 'name-changed',
      label: `${asText(event.from)} → ${asText(event.to)}`,
    };
  }
  if (type === 'automation-changed') {
    const label = [asText(event.action), asText(event.automationName)]
      .filter((part) => part)
      .join(': ');
    return { type: 'tool-call', name: type, label };
  }
  return { type: 'tool-call', name: type || 'event' };
}

/** The transcript's entries as chat messages, in time order. */
export function transcriptMessages(entries: TranscriptEntry[]): Message[] {
  const ordered = entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => (a.entry.timestampMs ?? 0) - (b.entry.timestampMs ?? 0) || a.index - b.index)
    .map(({ entry }) => entry);

  const messages: Message[] = [];
  let lastTurn: string | null = null;

  const says = (entry: TranscriptEntry, blocks: Block[]) => {
    if (!blocks.length) return;
    const turn = entry.requestId ?? null;
    const last = messages[messages.length - 1];
    if (last && last.role === 'assistant' && turn && turn === lastTurn) {
      last.blocks.push(...blocks);
    } else {
      messages.push({
        id: entry.id,
        role: 'assistant',
        createdAt: iso(entry.timestampMs),
        blocks,
        attachments: [],
      });
    }
    lastTurn = turn;
  };

  for (const entry of ordered) {
    switch (entry.kind) {
      case 'message': {
        const text = asText(entry.content).trim();
        if (entry.role === 'user') {
          lastTurn = null;
          if (text) {
            messages.push({
              id: entry.id,
              role: 'user',
              createdAt: iso(entry.timestampMs),
              blocks: [{ type: 'text', markdown: text }],
              attachments: [],
            });
          }
        } else {
          says(entry, text ? [{ type: 'text', markdown: text }] : []);
          if (entry.isStreaming === true) {
            const last = messages[messages.length - 1];
            if (last && last.role === 'assistant') last.incomplete = true;
          }
        }
        break;
      }
      case 'send-message': {
        const { blocks, answer } = botBlocks(entry);
        says(entry, blocks);
        if (answer !== undefined) {
          lastTurn = null;
          messages.push({
            id: `${entry.id}-answer`,
            role: 'user',
            createdAt: null,
            blocks: [{ type: 'text', markdown: answer }],
            attachments: [],
          });
        }
        break;
      }
      case 'event':
        says(entry, [eventBlock(entry)]);
        break;
      default:
        says(entry, [{ type: 'unreadable', kind: entry.kind || 'entry' }]);
    }
  }
  return messages;
}

/** A bot agent as the chat summary it is listed under. */
export function botSummary(agent: Agent, origin: string): ConversationSummary {
  return {
    id: grokBotChatId(agent.id),
    platform: 'grok',
    title: agent.name || agent.id,
    createdAt: iso(agent.createdAt),
    updatedAt: iso(agent.updatedAt),
    url: `${origin}/bot/${agent.id}`,
    project: 'Grok Bot',
  };
}
