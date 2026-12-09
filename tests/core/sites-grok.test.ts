import { describe, expect, it } from 'vitest';
import { GrokAdapter } from '../../src/adapters/grok/adapter';
import { transcriptMessages } from '../../src/adapters/grok/transcript';
import { toConversation, toMessage } from '../../src/adapters/grok/thread';
import { grokBotAgentId, grokProjectId, parseGrokUrl } from '../../src/adapters/grok/urls';
import type {
  ConversationMeta,
  Response as GrokResponse,
  ResponseNode,
  TranscriptEntry,
} from '../../src/adapters/grok/wire';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

function meta(id: string, title = 'A chat'): ConversationMeta {
  return {
    conversationId: id,
    title,
    createTime: null,
    modifyTime: null,
    workspaces: [],
  };
}

function node(responseId: string, parentResponseId: string | null): ResponseNode {
  return {
    responseId,
    sender: 'assistant',
    parentResponseId,
  };
}

function answer(
  responseId: string,
  parentResponseId: string | null,
  extra: Record<string, unknown> = {},
) {
  return {
    responseId,
    parentResponseId,
    createTime: null,
    model: null,
    query: null,
    thinkingStartTime: null,
    thinkingEndTime: null,
    sender: 'assistant',
    message: '',
    steps: [],
    webSearchResults: [],
    citedWebSearchResults: [],
    fileAttachmentsMetadata: [],
    fileAttachmentAssetMetadata: [],
    cardAttachmentsJson: [],
    ...extra,
  } as unknown as GrokResponse;
}

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('Grok addresses', () => {
  it('reads bot, chat, project-chat and answer ids', () => {
    expect(parseGrokUrl('https://grok.com/bot/AbCdEf01-2345-4678-9abc-DEF012345678')).toEqual({
      id: 'bot-AbCdEf01-2345-4678-9abc-DEF012345678',
      responseId: null,
    });
    expect(parseGrokUrl(`https://grok.com/c/${A.toUpperCase()}?rid=${B.toUpperCase()}`)).toEqual({
      id: A,
      responseId: B.toUpperCase(),
    });
    expect(parseGrokUrl(`https://grok.com/project/${A}?chat=${B.toUpperCase()}`)).toEqual({
      id: B,
      responseId: null,
    });
    expect(parseGrokUrl(`https://www.grok.com/c/${A}`)).toBeNull();
    expect(grokProjectId(`https://grok.com/project/${A.toUpperCase()}/files`)).toBe(A);
    expect(grokBotAgentId('bot-KeepCase')).toBe('KeepCase');
    expect(grokBotAgentId(A)).toBeNull();
  });
});

describe('Grok answer tree', () => {
  it('shows the newest path and keeps every other leaf as a branch', () => {
    const chat = toConversation(
      meta(C, 'Trip'),
      [node(A, null), node(B, A), node('c1', A), node('d1', B)],
      [
        answer(A, null, { sender: 'human', message: 'Plan', createTime: '2026-01-01T10:00:00Z' }),
        answer(B, A, { message: 'Newest', createTime: '2026-01-01T10:05:00Z', model: 'grok-4' }),
        answer('c1', A, { message: 'Older', createTime: '2026-01-01T10:02:00Z' }),
        answer('d1', B, { message: 'Later', createTime: '2026-01-01T10:03:00Z' }),
      ],
      { url: `https://grok.com/c/${C}`, assetsOrigin: 'https://assets.grok.com', responseId: null },
    );

    expect(chat.messages.map((message) => message.id)).toEqual([A, B, 'd1']);
    expect(chat.model).toBe('grok-4');
    expect(chat.branches.map((branch) => branch.forkAfterMessageId)).toEqual([A]);
    expect(chat.branches.map((branch) => branch.messages[0]?.id)).toEqual(['c1']);
  });

  it('takes cards out of an answer and reports the unknown ones', () => {
    const message = toMessage(
      answer(A, null, {
        message:
          'Hello <grok:render card_type="citation_card"></grok:render> there <grok:render card_type="weather_card"></grok:render>',
        steps: [{ text: ['Look'], tags: ['header'] }],
        thinkingStartTime: '2026-01-01T10:00:00Z',
        thinkingEndTime: '2026-01-01T10:00:04Z',
        webSearchResults: [{ title: 'Guide', url: 'https://example.com/a' }],
      }),
      'https://assets.grok.com',
    );

    expect(message.blocks).toEqual([
      { type: 'thinking', markdown: '**Look**', seconds: 4 },
      {
        type: 'web-search',
        query: '',
        results: [{ title: 'Guide', url: 'https://example.com/a' }],
      },
      { type: 'text', markdown: 'Hello  there' },
      { type: 'unreadable', kind: 'weather_card' },
    ]);
  });

  it('names files from metadata and skips a repeated key', () => {
    const message = toMessage(
      answer(A, null, {
        sender: 'human',
        message: 'See attached',
        fileAttachmentsMetadata: [
          { fileName: 'photo.jpg', fileUri: 'users/u/photo.jpg', fileMimeType: 'image/jpeg' },
          { fileName: 'again.jpg', fileUri: 'users/u/photo.jpg' },
          { fileName: 'lost.txt' },
        ],
      }),
      'https://assets.grok.com',
    );

    expect(message.attachments.map((file) => file.name)).toEqual(['photo.jpg', 'lost.txt']);
    expect(message.attachments[0]).toMatchObject({
      origin: 'user-upload',
      mime: 'image/jpeg',
      source: { kind: 'url', url: 'https://assets.grok.com/users/u/photo.jpg' },
    });
    expect(message.attachments[1]).toMatchObject({ source: null, note: 'unavailable' });
  });
});

describe('Grok Bot transcript', () => {
  const entry = (over: Partial<TranscriptEntry>): TranscriptEntry =>
    ({
      kind: 'message',
      id: 'e',
      timestampMs: 1_000,
      ...over,
    }) as TranscriptEntry;

  it('keeps a streamed answer together and turns a widget answer into a user turn', () => {
    const messages = transcriptMessages([
      entry({ id: 'u', role: 'user', content: '  Find a lamp  ', timestampMs: 1_000 }),
      entry({
        id: 'a1',
        role: 'assistant',
        requestId: 'req',
        content: 'Looking',
        timestampMs: 2_000,
      }),
      entry({
        id: 'a2',
        role: 'assistant',
        requestId: 'req',
        content: 'Found one',
        isStreaming: true,
        timestampMs: 3_000,
      }),
      entry({
        id: 'w',
        kind: 'send-message',
        requestId: 'req2',
        timestampMs: 4_000,
        message: {
          type: 'widget',
          widget: { prompt: ' Which one? ', options: [{ label: 'Red' }, { label: '' }] },
        },
        respondedValue: ' Red ',
      }),
    ]);

    expect(messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'assistant',
      'user',
    ]);
    expect(messages[1]!.blocks).toEqual([
      { type: 'text', markdown: 'Looking' },
      { type: 'text', markdown: 'Found one' },
    ]);
    expect(messages[1]!.incomplete).toBe(true);
    expect(messages[2]!.blocks).toEqual([{ type: 'text', markdown: 'Which one?\n\n- Red' }]);
    expect(messages[3]!.blocks).toEqual([{ type: 'text', markdown: 'Red' }]);
  });
});

describe('Grok adapter', () => {
  it('lists chats once and names the ones a project holds', async () => {
    const seen: string[] = [];
    const fetch = (url: string, init?: RequestInit): Promise<Response> => {
      seen.push(`${init?.method ?? 'GET'} ${url}`);
      const target = new URL(url);
      if (
        target.pathname === '/rest/app-chat/conversations' &&
        !target.searchParams.has('workspaceId')
      ) {
        return Promise.resolve(
          target.searchParams.has('pageToken')
            ? reply({ conversations: [meta(A), meta(C)] })
            : reply({ conversations: [meta(A), meta(B)], nextPageToken: 'p2' }),
        );
      }
      if (target.pathname === '/rest/workspaces') {
        return Promise.resolve(
          reply({
            workspaces: [{ workspaceId: 'w1', name: 'Home' }],
          }),
        );
      }
      if (target.pathname === '/rest/app-chat/conversations') {
        return Promise.resolve(reply({ conversations: [meta(A)] }));
      }
      return Promise.resolve(reply({}, 404));
    };

    const adapter = new GrokAdapter(fetch, () => 'https://grok.com/', undefined, undefined, null);
    const progress: number[] = [];
    const list = await adapter.listConversations((loaded) => progress.push(loaded));

    expect(list.conversations.map((chat) => chat.id)).toEqual([A, B, C]);
    expect(list.conversations[0]!.project).toBe('Home');
    expect(progress).toEqual([2, 3]);
    expect(seen.some((request) => request.includes('workspaceId=w1'))).toBe(true);
  });

  it('reads responses in batches of a hundred', async () => {
    const nodes = Array.from({ length: 101 }, (_, index) =>
      node(`r${index}`, index === 0 ? null : `r${index - 1}`),
    );
    const responses = Object.fromEntries(
      nodes.map((item, index) => [
        item.responseId,
        answer(item.responseId, item.parentResponseId ?? null, {
          sender: index === 0 ? 'human' : 'assistant',
          message: `turn ${index}`,
        }),
      ]),
    );
    const batches: number[] = [];
    const fetch = (url: string, init?: RequestInit): Promise<Response> => {
      const target = new URL(url);
      if (target.pathname.endsWith('/response-node')) {
        return Promise.resolve(reply({ responseNodes: nodes }));
      }
      if (target.pathname.endsWith('/load-responses')) {
        const text = typeof init?.body === 'string' ? init.body : '{}';
        const body = JSON.parse(text) as { responseIds: string[] };
        batches.push(body.responseIds.length);
        return Promise.resolve(
          reply({
            responses: body.responseIds.map((id) => responses[id]),
          }),
        );
      }
      return Promise.resolve(reply({ conversation: meta(A) }));
    };

    const adapter = new GrokAdapter(fetch, () => `https://grok.com/c/${A}`);
    const chat = await adapter.getConversation(A);

    expect(batches).toEqual([100, 1]);
    expect(chat.messages).toHaveLength(101);
  });
});
