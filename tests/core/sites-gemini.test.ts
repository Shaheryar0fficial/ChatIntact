import { describe, expect, it } from 'vitest';
import { GeminiAdapter } from '../../src/adapters/gemini/adapter';
import {
  NoResultError,
  RpcStatusError,
  parseBatchResponse,
  parsePageTokens,
} from '../../src/adapters/gemini/wire';
import {
  findFiles,
  readFile,
  readGems,
  readHistoryPage,
  readListEntry,
  readNotebook,
  readTurn,
  timestamp,
  type RawTurn,
} from '../../src/adapters/gemini/shapes';
import { cleanAnswer, toAttachment, toConversation } from '../../src/adapters/gemini/chat';
import {
  SEED_WORDS,
  discoverSignature,
  readSearchAnswer,
  searchCoverage,
  searchWords,
  seedWords,
  signatureIn,
  sweepSearch,
  type SearchHit,
} from '../../src/adapters/gemini/search';
import {
  accountPrefixOf,
  geminiConversationId,
  geminiNotebookId,
  parseGeminiUrl,
} from '../../src/adapters/gemini/urls';
import { ChatNotFoundError } from '../../src/adapters/errors';
import type { FetchLike } from '../../src/util/http';

const G = 'https://gemini.google.com';
const A = 'aaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbb';
const C = 'cccccccccccccccc';
const NB = '0b0b0b0b-1111-4222-8333-444455556666';
const SEC = 1_700_000_000;

interface Call {
  url: string;
  body: string | undefined;
}

type Reply = { status?: number; body?: unknown } | 'network-error';

function fakeFetch(route: (call: Call) => Reply): { fetch: FetchLike; log: Call[] } {
  const log: Call[] = [];
  const fetch: FetchLike = (input, init) => {
    const call: Call = {
      url: String(input),
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    log.push(call);
    const reply = route(call);
    if (reply === 'network-error') return Promise.reject(new TypeError('Failed to fetch'));
    const body = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? null);
    return Promise.resolve(new Response(body, { status: reply.status ?? 200 }));
  };
  return { fetch, log };
}

function wrb(rpc: string, payload: unknown): string {
  return `)]}'\n\n1\n${JSON.stringify([
    [
      'wrb.fr',
      rpc,
      payload === undefined ? null : JSON.stringify(payload),
      null,
      null,
      null,
      'generic',
    ],
  ])}\n`;
}

function rpcOf(body: string | undefined): { rpc: string; args: unknown } {
  const form = new URLSearchParams(body ?? '');
  const freq = JSON.parse(form.get('f.req') ?? '[]') as [[[string, string]]];
  const [rpc, argsText] = freq[0][0];
  return { rpc, args: JSON.parse(argsText) as unknown };
}

const TOKENS =
  '<script>window.WIZ_global_data = {"cfb2h":"bl","FdrFJe":"sid","SNlM0e":"at"};</script>';

function historyTurn(responseId: string, answer: string): unknown[] {
  const answers: unknown[] = [];
  answers[0] = [['c1', [answer]]];
  return [
    ['c_x', responseId],
    [],
    [['Question', 0, null, null, [[null, null, null, null]]]],
    answers,
    [SEC],
  ];
}

function notebookBody(): unknown[] {
  const body: unknown[] = ['Thesis'];
  body[10] = [[]];
  body[14] = ['📘', [SEC], 0, null, [SEC]];
  return body;
}

const searchBody = (): unknown => [
  {
    data: {
      viewer: {
        rpcs: {
          searchHistory: {
            historySnippets: [
              {
                conversation: { conversationId: `c_${A}`, title: 'Found' },
                snippets: [{ text: 'some text', timestamp: '2026-01-01T00:00:00Z' }],
              },
            ],
          },
        },
      },
    },
  },
];

function geminiServer() {
  const items: unknown[][] = [
    [`c_${A}`, 'Alpha', false, null, null, [SEC], null, 'gem1'],
    [`c_${B}`, 'Beta', false, null, null, [SEC - 10], null, null],
    [`c_${A}`, 'Alpha moved', false, null, null, [SEC - 20], null, null],
    [`c_${C}`, 'Gamma', false, null, null, [SEC - 30], null, `notebooks/${NB}`],
  ];
  return fakeFetch((call) => {
    const url = new URL(call.url);
    if (url.pathname.endsWith('/app')) return { body: TOKENS };
    if (url.pathname.includes('/graphql/')) return { body: searchBody() };
    const { rpc, args } = rpcOf(call.body);
    const a = args as unknown[];
    if (rpc === 'CNgdBe') {
      if (a.length === 5) {
        return { body: wrb(rpc, [null, null, [[`notebooks/${NB}`, notebookBody()]]]) };
      }
      return {
        body: wrb(rpc, a[0] === 1 ? [null, null, [['gem1', ['Gem One']]]] : [null, null, []]),
      };
    }
    if (rpc === 'MaZiqc') {
      if (a[0] === 1) {
        const id = (a[2] as unknown[])[5] as string;
        const found = items.find((item) => item[0] === id);
        return { body: wrb(rpc, [null, null, found ? [found] : []]) };
      }
      const start = a[1] === 'p2' ? 2 : 0;
      const slice = items.slice(start, start + 2);
      return { body: wrb(rpc, [null, start + slice.length < items.length ? 'p2' : null, slice]) };
    }
    if (rpc === 'hNvQHb') {
      const id = String(a[0]);
      const known = items.some((item) => item[0] === id);
      return { body: wrb(rpc, known ? [[historyTurn('r1', 'Answer')], null] : undefined) };
    }
    if (rpc === 'HcT8bb') return { body: wrb(rpc, [[`notebooks/${NB}`, notebookBody()]]) };
    return { status: 500, body: 'nope' };
  });
}

describe('Gemini addresses', () => {
  it('reads chat, account and notebook addresses', () => {
    expect(parseGeminiUrl(`${G}/app/${A}`)).toEqual({ id: A, accountPrefix: '', gemId: null });
    expect(parseGeminiUrl(`${G}/u/2/gem/gem1/${B}/?x=1`)).toEqual({
      id: B,
      accountPrefix: '/u/2',
      gemId: 'gem1',
    });
    expect(parseGeminiUrl(`${G}/app/${A.toUpperCase()}`)).toBeNull();
    expect(parseGeminiUrl(`http://gemini.google.com/app/${A}`)).toBeNull();
    expect(accountPrefixOf(`${G}/u/12/app/${A}`)).toBe('/u/12');
    expect(geminiConversationId(`${G}/app/${A}`)).toBe(A);
    expect(geminiNotebookId(`${G}/notebook/${NB.toUpperCase()}`)).toBe(NB);
    expect(geminiNotebookId(`${G}/notebook/${A}`)).toBeNull();
  });
});

describe('Gemini wire', () => {
  it('reads the page tokens and treats a page without them as signed out', () => {
    expect(parsePageTokens(TOKENS)).toEqual({ at: 'at', bl: 'bl', sid: 'sid' });
    expect(parsePageTokens('{"cfb2h":"x"}')).toBeNull();
    expect(parsePageTokens('{"SNlM0e":""}')).toBeNull();
  });

  it('reads the deciding RPC from an answer', () => {
    expect(parseBatchResponse(wrb('Rpc1', [1, 'two']), 'Rpc1')).toEqual([1, 'two']);
    expect(() => parseBatchResponse(wrb('Other', 1), 'Rpc1')).toThrow(NoResultError);

    const status = `)]}'\n\n1\n${JSON.stringify([['wrb.fr', 'Rpc1', null, null, null, [13], 'generic']])}\n`;
    expect(() => parseBatchResponse(status, 'Rpc1')).toThrow(RpcStatusError);

    const none = `)]}'\n\n1\n${JSON.stringify([['wrb.fr', 'Rpc1', null, null, null, null, 'generic']])}\n`;
    expect(parseBatchResponse(none, 'Rpc1')).toBeNull();
  });

  it('describes an answer without a result', () => {
    try {
      parseBatchResponse(')]}\'\n\n[["er",null,null,null,null,400]]\n', 'Rpc1');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(NoResultError);
      expect((error as NoResultError).shape).toContain('"er"');
    }
  });
});

describe('Gemini positional arrays', () => {
  it('turns seconds and nanos into a stamp', () => {
    expect(timestamp([1_700_000_000, 500_000_000])).toBe('2023-11-14T22:13:20.500Z');
    expect(timestamp(['x'])).toBeNull();
    expect(() => timestamp([1e20])).toThrow(RangeError);
  });

  it('reads a file entry and finds nested files', () => {
    const entry = [
      null,
      1,
      'photo.png',
      'https://image',
      null,
      'tok',
      null,
      [null, 'https://download'],
      null,
      null,
      null,
      'image/png',
      null,
      null,
      null,
      [10, 20, 30],
    ];
    expect(readFile(entry)).toEqual({
      kind: 1,
      name: 'photo.png',
      mime: 'image/png',
      url: 'https://download',
      width: 10,
      height: 20,
      size: 30,
    });
    expect(readFile([null, 'not a kind', 'bad'])).toBeNull();
    expect(findFiles([[entry]])).toHaveLength(1);
  });

  it('reads a turn, choosing the shown answer', () => {
    const turn = [
      ['c_x', 'r1'],
      [],
      [
        [
          'Hello',
          0,
          null,
          null,
          [
            [
              null,
              null,
              null,
              [
                [
                  null,
                  1,
                  'in.png',
                  null,
                  null,
                  't',
                  null,
                  [null, 'https://in'],
                  null,
                  null,
                  null,
                  'image/png',
                ],
              ],
            ],
          ],
        ],
      ],
      (() => {
        const answers: unknown[] = [];
        answers[0] = [
          ['rc1', ['Answer [cite: 1]']],
          ['rc2', ['Other']],
        ];
        answers[3] = 'rc1';
        answers[21] = '2.5 Pro';
        return answers;
      })(),
      [SEC, 0],
    ];
    const parsed = readTurn(turn, 't');
    expect(parsed.responseId).toBe('r1');
    expect(parsed.prompt).toBe('Hello');
    expect(parsed.answer).toBe('Answer [cite: 1]');
    expect(parsed.uploads.map((file) => file.name)).toEqual(['in.png']);
    expect(parsed.model).toBe('2.5 Pro');
    expect(parsed.createdAt).toBe('2023-11-14T22:13:20.000Z');
  });

  it('keeps a broken turn as unreadable', () => {
    const page = [[historyTurn('r1', 'A'), [['c_x', 5], [], [], [], [SEC]]], null];
    const parsed = readHistoryPage(page, 'p');
    expect(parsed.turns).toHaveLength(2);
    expect(parsed.turns[0]!.responseId).toBe('r1');
    expect(parsed.turns[1]!.unreadable).toBe(true);
    expect(parsed.turns[1]!.responseId).toBe('p[0][1]');
  });

  it('reads list entries, Gems and notebooks', () => {
    expect(readListEntry([`c_${A}`, 'Title', true, null, null, [SEC], null, 'gem1'], 'x')).toEqual({
      id: A,
      title: 'Title',
      pinned: true,
      updatedAt: '2023-11-14T22:13:20.000Z',
      gemId: 'gem1',
    });

    const gems = [
      null,
      null,
      [
        ['g1', ['Gem one', 'about']],
        ['g2', ['']],
        [7, ['bad']],
      ],
    ];
    expect([...readGems(gems)]).toEqual([['g1', 'Gem one']]);

    const body: unknown[] = ['Notes'];
    body[10] = [
      [
        [
          null,
          4,
          'doc.pdf',
          null,
          null,
          'notebooks/n1/sources/s1',
          null,
          null,
          null,
          [SEC],
          null,
          'application/pdf',
        ],
      ],
    ];
    body[14] = ['📘', [SEC + 100], 1, null, [SEC + 200]];
    expect(readNotebook(['notebooks/n1', body])).toEqual({
      id: 'n1',
      name: 'Notes',
      createdAt: '2023-11-14T22:16:40.000Z',
      updatedAt: '2023-11-14T22:15:00.000Z',
      sources: [
        {
          id: 'notebooks/n1/sources/s1',
          name: 'doc.pdf',
          mime: 'application/pdf',
          addedAt: '2023-11-14T22:13:20.000Z',
        },
      ],
    });
  });
});

describe('Gemini conversation', () => {
  it('cleans citations, file tags and placeholder lines', () => {
    const text =
      'Hello [cite: 1, 2]\n\n\n\nworld[cite_start] here[cite_end]\n[file-tag: a]\nhttp://googleusercontent.com/image_generation_content/0_12\nend';
    expect(cleanAnswer(text)).toBe('Hello\n\nworld here\nend');
  });

  it('describes attachments by their links and type', () => {
    const html = toAttachment(
      {
        kind: 10,
        name: 'page.html',
        mime: 'text/html; charset=utf-8',
        url: 'https://example.com/x',
      },
      'id',
      'user-upload',
      0,
    );
    expect(html.source).toEqual({ kind: 'url', url: 'https://example.com/x' });

    const image = toAttachment(
      {
        kind: 1,
        name: 'a.png',
        mime: 'image/png',
        url: 'https://lh3.googleusercontent.com/a=s1',
        size: 99,
      },
      'i',
      'image',
      0,
    );
    expect(image.size).toBeUndefined();
    expect(image.source).toMatchObject({ kind: 'url' });

    expect(toAttachment({ kind: 8, name: 'doc' }, 'x', 'project-knowledge', 0)).toEqual({
      id: 'x',
      name: 'doc',
      origin: 'project-knowledge',
      source: null,
      note: 'unavailable',
    });
  });

  it('builds messages oldest first with the newest model', () => {
    const turns: RawTurn[] = [
      {
        responseId: 'r1',
        prompt: 'Q1',
        uploads: [],
        answer: 'A1 [cite: 1]',
        generated: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        model: 'm1',
      },
      {
        responseId: 'r2',
        prompt: '  ',
        uploads: [],
        answer: '',
        generated: [],
        createdAt: '2026-01-02T00:00:00.000Z',
        model: 'm2',
      },
    ];
    const chat = toConversation(turns, {
      id: 'c1',
      title: 'T',
      updatedAt: null,
      url: 'u',
      authUser: 0,
    });
    expect(chat.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(chat.updatedAt).toBe('2026-01-02T00:00:00.000Z');
    expect(chat.model).toBe('m2');
    expect(chat.messages.map((message) => message.id)).toEqual(['r1:user', 'r1', 'r2:user', 'r2']);
    expect(chat.messages[0]!.blocks).toEqual([{ type: 'text', markdown: 'Q1' }]);
    expect(chat.messages[1]!.blocks).toEqual([{ type: 'text', markdown: 'A1' }]);
    expect(chat.messages[2]!.blocks).toEqual([]);
  });

  it('shows an unreadable turn as one assistant message', () => {
    const chat = toConversation(
      [
        {
          responseId: 'p[0][0]',
          prompt: '',
          uploads: [],
          answer: '',
          generated: [],
          createdAt: null,
          unreadable: true,
        },
      ],
      { id: 'c1', title: '', updatedAt: null, url: 'u' },
    );
    expect(chat.messages).toHaveLength(1);
    expect(chat.messages[0]!.blocks).toEqual([
      { type: 'unreadable', kind: 'a turn in a format not known yet' },
    ]);
  });
});

describe('Gemini search helpers', () => {
  it('seeds words for the page language', () => {
    expect(seedWords('de-DE').slice(0, 2)).toEqual(['und', 'der']);
    expect(seedWords('ru')).toEqual(SEED_WORDS);
    expect(seedWords('en')).toEqual(SEED_WORDS);
    expect(seedWords('xx')).toEqual(SEED_WORDS);
  });

  it('keeps long, meaningful words', () => {
    expect(searchWords('The garden, TOMATO 2026 что-то')).toEqual(['garden', 'tomato']);
  });

  it('finds a signature in a script and in its search chunk', async () => {
    expect(signatureIn('x;id:`2/abc+def=`,metadata:{},name:`SearchChatsPageRefetchQuery`;y')).toBe(
      '2/abc+def=',
    );
    expect(signatureIn('nothing')).toBeNull();

    const direct = fakeFetch((call) =>
      call.url === 'https://www.gstatic.com/a.js'
        ? { body: 'id:`2/One=`,metadata:{},name:`SearchChatsPageRefetchQuery`' }
        : { status: 404, body: 'no' },
    );
    await expect(
      discoverSignature(
        direct.fetch,
        ['not a url', 'https://evil.example.com/x.js', 'https://www.gstatic.com/a.js'],
        [G, 'https://www.gstatic.com'],
      ),
    ).resolves.toBe('2/One=');
    expect(direct.log.map((call) => call.url)).toEqual(['https://www.gstatic.com/a.js']);

    const base = 'https://gemini.gstatic.com/_/mss/boq-bard/_/js/k=main.js';
    const chunk = 'https://gemini.gstatic.com/_/mss/boq-bard/_/js/js/SearchModalDialog-a1.js';
    const nested = fakeFetch((call) => {
      if (call.url === base) return { body: 'load("_/mss/boq-bard/_/js/SearchModalDialog-a1.js")' };
      if (call.url === chunk) {
        return { body: 'id:`2/Chunk=`,metadata:{},name:`SearchChatsPageRefetchQuery`' };
      }
      return { status: 404, body: 'no' };
    });
    await expect(
      discoverSignature(nested.fetch, [base], [G, 'https://gemini.gstatic.com']),
    ).resolves.toBe('2/Chunk=');
  });

  it('reads search hits and skips odd entries', () => {
    const answer = [
      {
        data: {
          viewer: {
            rpcs: {
              searchHistory: {
                historySnippets: [
                  {
                    conversation: { conversationId: 'c_a', title: 'A' },
                    snippets: [{ text: 'one', timestamp: '2026-01-01T00:00:00Z' }, { text: 'two' }],
                  },
                  { conversation: { conversationId: 'b' }, snippets: [{ text: 7 }] },
                  { conversation: { conversationId: 9 } },
                ],
              },
            },
          },
        },
      },
    ];
    expect(readSearchAnswer(answer)).toEqual([
      { id: 'a', title: 'A', timestamp: '2026-01-01T00:00:00Z', text: 'one\ntwo' },
      { id: 'b', title: '', timestamp: null, text: '' },
    ]);
    expect(readSearchAnswer([{ data: { viewer: { rpcs: { searchHistory: null } } } }])).toEqual([]);
    expect(() =>
      readSearchAnswer([{ data: { viewer: { rpcs: { searchHistory: { historySnippets: 3 } } } } }]),
    ).toThrow();
  });

  it('measures how much of the list a sweep covered', () => {
    expect(searchCoverage([], new Set())).toBeNull();
    const listed = new Set(Array.from({ length: 40 }, (_, index) => String(index)));
    const seen = [...Array.from({ length: 30 }, (_, index) => String(index)), 'x', 'y'];
    expect(searchCoverage(seen, listed)).toEqual({ share: 0.75, older: 3 });
  });

  it('snowballs words and stops at the query limit', async () => {
    const hits = new Map<string, SearchHit[]>([
      ['garden', [{ id: 'c1', title: 'Garden help', timestamp: null, text: 'tomato' }]],
      ['tomato', [{ id: 'c2', title: 'Tomato', timestamp: null, text: '' }]],
    ]);
    const asked: string[] = [];
    const result = await sweepSearch(
      (word) => {
        asked.push(word);
        return Promise.resolve(hits.get(word) ?? []);
      },
      { known: new Set(), seeds: ['garden', 'tomato'], maxQueries: 2, delayMs: 0 },
    );
    expect(asked).toEqual(['garden', 'tomato']);
    expect(result.end).toBe('limit');
    expect(result.queries).toBe(2);
    expect(result.hits.map((hit) => hit.id)).toEqual(['c1', 'c2']);
    expect(result.state.asked).toEqual(['garden', 'tomato']);
  });
});

describe('Gemini adapter', () => {
  it('lists chats once, with Gem and notebook names', async () => {
    const { fetch } = geminiServer();
    const adapter = new GeminiAdapter(
      fetch,
      () => `${G}/app`,
      G,
      async () => {},
    );
    const list = await adapter.listConversations();
    expect(list.conversations.map((chat) => chat.id)).toEqual([A, B, C]);
    expect(list.conversations[0]!.project).toBe('Gem One');
    expect(list.conversations[2]!.project).toBe('Thesis');
    expect(list.conversations[2]!.url).toBe(`${G}/app/${C}`);
  });

  it('stops at a known chat with the same time', async () => {
    const { fetch } = geminiServer();
    const adapter = new GeminiAdapter(
      fetch,
      () => `${G}/app`,
      G,
      async () => {},
    );
    const known = new Map([[B, new Date((SEC - 10) * 1000).toISOString()]]);
    const list = await adapter.listConversations(undefined, undefined, known);
    expect(list.reachedKnown).toBe(true);
    expect(list.conversations.map((chat) => chat.id)).toEqual([A, B]);
  });

  it('reads one chat with its Gem', async () => {
    const { fetch } = geminiServer();
    const adapter = new GeminiAdapter(
      fetch,
      () => `${G}/app`,
      G,
      async () => {},
    );
    const chat = await adapter.getConversation(A);
    expect(chat.title).toBe('Alpha');
    expect(chat.project).toBe('Gem One');
    expect(chat.url).toBe(`${G}/gem/gem1/${A}`);
    expect(chat.messages.map((message) => message.id)).toEqual(['r1:user', 'r1']);
  });

  it('says a chat is not there when it has no entry and no turns', async () => {
    const { fetch } = geminiServer();
    const adapter = new GeminiAdapter(
      fetch,
      () => `${G}/app`,
      G,
      async () => {},
    );
    await expect(adapter.getConversation('dddddddddddddddd')).rejects.toBeInstanceOf(
      ChatNotFoundError,
    );
  });

  it('lists and reads notebooks', async () => {
    const { fetch } = geminiServer();
    const adapter = new GeminiAdapter(
      fetch,
      () => `${G}/notebook/${NB}`,
      G,
      async () => {},
    );
    expect((await adapter.listProjects()).map((project) => project.name)).toEqual(['Thesis']);
    await expect(adapter.getCurrentProject()).resolves.toEqual({ id: NB, name: 'Thesis' });
  });

  it('searches with the built-in signature', async () => {
    const { fetch } = geminiServer();
    const adapter = new GeminiAdapter(
      fetch,
      () => `${G}/app`,
      G,
      async () => {},
    );
    const result = await adapter.searchConversations(new Set(), { maxQueries: 1, language: 'en' });
    expect(result.end).toBe('limit');
    expect(result.conversations.map((chat) => chat.id)).toEqual([A]);
    expect(result.conversations[0]!.foundBySearch).toBe(true);
  });

  it('rediscovers a renamed signature from the page scripts', async () => {
    const { fetch, log } = fakeFetch((call) => {
      const url = new URL(call.url);
      if (url.pathname.endsWith('/app')) return { body: TOKENS };
      if (url.pathname.includes('/graphql/')) {
        return url.searchParams.get('query_signature') === '2/New='
          ? { body: searchBody() }
          : { body: [{ errors: [{ message: 'unknown' }] }] };
      }
      if (call.url === 'https://www.gstatic.com/s.js') {
        return { body: 'id:`2/New=`,metadata:{},name:`SearchChatsPageRefetchQuery`' };
      }
      return { status: 404, body: 'no' };
    });
    const adapter = new GeminiAdapter(
      fetch,
      () => `${G}/app`,
      G,
      async () => {},
    );
    const result = await adapter.searchConversations(new Set(), {
      maxQueries: 1,
      scriptUrls: () => ['https://www.gstatic.com/s.js'],
    });
    expect(result.conversations.map((chat) => chat.id)).toEqual([A]);
    expect(log.some((call) => call.url === 'https://www.gstatic.com/s.js')).toBe(true);
  });
});
