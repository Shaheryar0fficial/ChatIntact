/** Turning Grok's answer tree into the shared Conversation shape. */
import type { Attachment, Block, Conversation, Message } from '../../model/conversation';
import { secondsBetween } from '../../util/dates';
import type { ConversationMeta, Response, ResponseNode } from './wire';

const KNOWN_CARDS = new Set([
  'generated_image_card',
  'render_generated_image',
  'rendered_file_card',
  'render_file',
  'render_inline_citation',
  'citation_card',
]);

const RENDER_TAG = /<grok:render\b([^>]*)>[\s\S]*?<\/grok:render>/g;

function attribute(attributes: string, name: string): string | null {
  const found = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes);
  return found ? found[1]! : null;
}

/** An answer with Grok's card tags taken out, plus the card kinds not shown elsewhere. */
export function stripCards(markdown: string): { markdown: string; unknownKinds: string[] } {
  const unknownKinds: string[] = [];
  const seen = new Set<string>();
  const bare = markdown.replace(RENDER_TAG, (_tag, attributes: string) => {
    const cardType = attribute(attributes, 'card_type');
    const type = attribute(attributes, 'type');
    const kind = cardType ?? type ?? 'card';
    const typeIsKnown = type !== null && KNOWN_CARDS.has(type);
    if (!KNOWN_CARDS.has(kind) && !typeIsKnown && !seen.has(kind)) {
      seen.add(kind);
      unknownKinds.push(kind);
    }
    return '';
  });
  return {
    markdown: bare
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
    unknownKinds,
  };
}

/** The first named project of a chat, trimmed; undefined when it has none. */
export function workspaceName(workspaces: readonly unknown[]): string | undefined {
  for (const workspace of workspaces) {
    if (!workspace || typeof workspace !== 'object') continue;
    const fields = workspace as Record<string, unknown>;
    const name = fields.name === null || fields.name === undefined ? fields.title : fields.name;
    if (typeof name === 'string' && name.trim()) return name.trim();
  }
  return undefined;
}

const asText = (value: unknown): string => (typeof value === 'string' ? value : '');

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export function fileSource(key: string, assetsOrigin: string) {
  return { kind: 'url' as const, url: `${assetsOrigin}/${key.replace(/^\/+/, '')}` };
}

function lastSegment(key: string): string {
  return key.split('/').filter(Boolean).pop() ?? '';
}

interface FileDraft {
  key: string;
  name: string;
  mime: string | null;
  size: number | null;
  generated: boolean;
}

function attachmentsOf(response: Response, assetsOrigin: string): Attachment[] {
  const files: Attachment[] = [];
  const used = new Set<string>();
  const assistant = response.sender === 'assistant';

  const add = (draft: FileDraft) => {
    if (draft.key && used.has(draft.key)) return;
    if (draft.key) used.add(draft.key);
    const source = draft.key ? fileSource(draft.key, assetsOrigin) : null;
    const origin = !draft.generated
      ? 'user-upload'
      : draft.mime && draft.mime.startsWith('image/')
        ? 'image'
        : 'model-generated';
    files.push({
      id: `${response.responseId}:file:${files.length}`,
      name: draft.name || lastSegment(draft.key) || 'file',
      ...(draft.mime ? { mime: draft.mime } : {}),
      ...(draft.size !== null && draft.size !== 0 ? { size: draft.size } : {}),
      origin,
      source,
      ...(source ? {} : { note: 'unavailable' as const }),
    });
  };

  for (const asset of response.fileAttachmentAssetMetadata) {
    add({
      key: asset.key ?? '',
      name: asset.name,
      mime: asset.mimeType ?? null,
      size: asset.sizeBytes,
      generated: asset.isModelGenerated || assistant,
    });
  }

  for (const meta of response.fileAttachmentsMetadata) {
    add({
      key: meta.fileUri ?? '',
      name: meta.fileName,
      mime: meta.fileMimeType ?? null,
      size: null,
      generated: assistant,
    });
  }

  for (const raw of response.cardAttachmentsJson) {
    let card: unknown;
    try {
      card = JSON.parse(raw);
    } catch {
      continue;
    }
    const fields = asRecord(card);
    if (!fields) continue;
    const chunk = asRecord(fields.image_chunk);
    if (chunk && typeof chunk.imageUrl === 'string' && chunk.imageUrl) {
      add({
        key: chunk.imageUrl,
        name: '',
        mime: typeof chunk.mimeType === 'string' && chunk.mimeType ? chunk.mimeType : null,
        size: null,
        generated: true,
      });
    }
    if (fields.cardType === 'rendered_file_card' && typeof fields.url === 'string' && fields.url) {
      add({
        key: fields.url,
        name: typeof fields.file_name === 'string' ? fields.file_name : '',
        mime: typeof fields.mime_type === 'string' && fields.mime_type ? fields.mime_type : null,
        size: typeof fields.file_size === 'number' ? fields.file_size : null,
        generated: true,
      });
    }
  }

  return files;
}

function thinkingBlock(response: Response): Block | null {
  const steps: string[] = [];
  for (const step of response.steps) {
    const body = step.text.join('\n').trim();
    if (!body) continue;
    steps.push(step.tags.includes('header') ? `**${body}**` : body);
  }
  if (!steps.length) return null;
  const seconds = secondsBetween(response.thinkingStartTime, response.thinkingEndTime);
  return {
    type: 'thinking',
    markdown: steps.join('\n\n'),
    ...(seconds ? { seconds } : {}),
  };
}

function searchBlock(response: Response): Block | null {
  const seen = new Set<string>();
  const results = [...response.webSearchResults, ...response.citedWebSearchResults]
    .filter((result) => result.url && !seen.has(result.url) && Boolean(seen.add(result.url)))
    .map((result) => ({ title: result.title || result.url, url: result.url }));
  return results.length ? { type: 'web-search', query: response.query ?? '', results } : null;
}

/** One Grok response as a message. */
export function toMessage(response: Response, assetsOrigin: string): Message {
  const attachments = attachmentsOf(response, assetsOrigin);
  const createdAt = response.createTime ?? null;
  if (response.sender !== 'assistant') {
    return {
      id: response.responseId,
      role: 'user',
      createdAt,
      blocks: response.message.trim() ? [{ type: 'text', markdown: response.message }] : [],
      attachments,
    };
  }
  const blocks: Block[] = [];
  const thinking = thinkingBlock(response);
  if (thinking) blocks.push(thinking);
  const search = searchBlock(response);
  if (search) blocks.push(search);
  const answer = stripCards(response.message);
  if (answer.markdown) blocks.push({ type: 'text', markdown: answer.markdown });
  for (const kind of answer.unknownKinds) blocks.push({ type: 'unreadable', kind });
  return { id: response.responseId, role: 'assistant', createdAt, blocks, attachments };
}

/** Where a conversation is shown and where its files are served. */
export interface ThreadContext {
  url: string;
  assetsOrigin: string;
  /** The answer the page has open, when it belongs to this chat. */
  responseId: string | null;
}

/** The tree of answers and edits, with the shown path and every other leaf as a branch. */
export function toConversation(
  meta: ConversationMeta,
  nodes: ResponseNode[],
  responses: Response[],
  context: ThreadContext,
): Conversation {
  const byId = new Map(responses.map((response) => [response.responseId, response]));
  const counted = nodes.filter((node) => byId.has(node.responseId));
  const order = new Map(counted.map((node, index) => [node.responseId, index]));
  const parentOf = new Map<string, string | null>();
  const children = new Map<string, string[]>();
  const roots: string[] = [];

  for (const node of counted) {
    const parent =
      node.parentResponseId && byId.has(node.parentResponseId) ? node.parentResponseId : null;
    parentOf.set(node.responseId, parent);
    if (parent === null) {
      roots.push(node.responseId);
    } else {
      const siblings = children.get(parent) ?? [];
      siblings.push(node.responseId);
      children.set(parent, siblings);
    }
  }

  const age = (id: string) => byId.get(id)?.createTime ?? '';

  const newest = (ids: string[]): string | null => {
    let best: string | null = null;
    for (const id of ids) {
      if (best === null) {
        best = id;
        continue;
      }
      const compared = age(id).localeCompare(age(best));
      if (compared > 0 || (compared === 0 && (order.get(id) ?? 0) > (order.get(best) ?? 0))) {
        best = id;
      }
    }
    return best;
  };

  const pathTo = (id: string): string[] => {
    const chain: string[] = [];
    const visited = new Set<string>();
    let at: string | null = id;
    while (at !== null && !visited.has(at)) {
      visited.add(at);
      chain.push(at);
      at = parentOf.get(at) ?? null;
    }
    return chain.reverse();
  };

  const shown: string[] = [];
  if (context.responseId !== null && byId.has(context.responseId)) {
    shown.push(...pathTo(context.responseId));
  }
  for (;;) {
    const last = shown[shown.length - 1];
    const next = newest(last === undefined ? roots : (children.get(last) ?? []));
    if (next === null || shown.includes(next)) break;
    shown.push(next);
  }

  const emitted = new Set(shown);
  const leaves = counted
    .map((node) => node.responseId)
    .filter((id) => !children.has(id) && !emitted.has(id))
    .sort((a, b) => age(a).localeCompare(age(b)));

  const branches = leaves.flatMap((leaf) => {
    const path = pathTo(leaf);
    const forkIndex = path.reduce((at, id, index) => (emitted.has(id) ? index : at), -1);
    const rest = path.slice(forkIndex + 1);
    for (const id of rest) emitted.add(id);
    return rest.length
      ? [
          {
            forkAfterMessageId: path[forkIndex] ?? null,
            messages: rest.map((id) => toMessage(byId.get(id)!, context.assetsOrigin)),
          },
        ]
      : [];
  });

  let model: string | undefined;
  for (const id of shown) {
    const found = byId.get(id)?.model;
    if (found) model = found;
  }
  const project = workspaceName(meta.workspaces);
  const header = {
    id: meta.conversationId,
    platform: 'grok' as const,
    title: meta.title,
    createdAt: meta.createTime ?? null,
    updatedAt: meta.modifyTime ?? null,
    url: context.url,
  };

  return {
    ...header,
    messages: shown.map((id) => toMessage(byId.get(id)!, context.assetsOrigin)),
    branches,
    ...(model ? { model } : {}),
    ...(project ? { project } : {}),
  };
}

/** The title of a link line for a card's line or product. */
export function cardLine(title: string, url: string, details: string[]): string {
  const name = (title.trim() || url).replace(/[\\[\]]/g, '\\$&');
  const head = /^https?:\/\//.test(url) ? `[${name}](<${url}>)` : name;
  const shown = details.filter((detail) => detail);
  return shown.length ? `- ${head} · ${shown.join(' · ')}` : `- ${head}`;
}

export { asList, asRecord, asText };
