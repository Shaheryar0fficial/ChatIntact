import { describe, expect, it, vi } from 'vitest';
import { DeepseekAdapter } from '../../src/adapters/deepseek/adapter';
import { growTree, modeOf } from '../../src/adapters/deepseek/branches';
import { linkCitations } from '../../src/adapters/deepseek/citations';
import {
  deepseekConversationId,
  deepseekFileUrl,
  isoFromSeconds,
} from '../../src/adapters/deepseek/urls';
import { toMessage } from '../../src/adapters/deepseek/turns';
import { historySchema } from '../../src/adapters/deepseek/wire';
import { ChatNotFoundError, PlatformFormatError } from '../../src/adapters/errors';

const ORIGIN = 'https://chat.deepseek.com';
const FILES = 'https://files.deepseeksvc.com';
const CHAT = 'aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb';

const envelope = (bizData: unknown, over: Record<string, unknown> = {}) => ({
  code: 0,
  msg: '',
  data: { biz_code: 0, biz_msg: '', biz_data: bizData },
  ...over,
});
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

const session = (id = CHAT, over: Record<string, unknown> = {}) => ({
  id,
  title: 'Moon facts',
  updated_at: 1_770_000_500,
  inserted_at: 1_770_000_000,
  pinned: false,
  model_type: 'default',
  current_message_id: null,
  ...over,
});
const message = (id: number, parent: number | null, over: Record<string, unknown> = {}) => ({
  message_id: id,
  parent_id: parent,
  role: id % 2 ? 'USER' : 'ASSISTANT',
  status: 'FINISHED',
  inserted_at: 1_770_000_000 + id,
  thinking_enabled: false,
  search_enabled: false,
  fragments: [{ type: id % 2 ? 'REQUEST' : 'RESPONSE', content: `text ${id}` }],
  ...over,
});
const parsed = (messages: unknown[], over: Record<string, unknown> = {}) =>
  historySchema.parse({ chat_session: session(CHAT, over), chat_messages: messages });

function adapterOver(handler: (url: URL) => unknown, token: string | null = 'secret') {
  const requests: { url: URL; init: RequestInit | undefined }[] = [];
  const sleeps: number[] = [];
  const fetchFn = vi.fn((address: string, init?: RequestInit) => {
    const url = new URL(address);
    requests.push({ url, init });
    return Promise.resolve(json(handler(url)));
  });
  const adapter = new DeepseekAdapter(
    fetchFn,
    () => `${ORIGIN}/a/chat/s/${CHAT}`,
    () => token,
    ORIGIN,
    FILES,
    (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
  );
  return { adapter, requests, sleeps };
}

describe('DeepSeek addresses', () => {
  it('reads the chat id of an open chat, lower-cased, only on the DeepSeek origin', () => {
    expect(deepseekConversationId(`${ORIGIN}/a/chat/s/${CHAT.toUpperCase()}`)).toBe(CHAT);
    expect(deepseekConversationId(`${ORIGIN}/a/chat/s/${CHAT}/more?x=1`)).toBe(CHAT);
    expect(deepseekConversationId(`${ORIGIN}/a/chat/s/${CHAT}x`)).toBeNull();
    expect(deepseekConversationId(`${ORIGIN}/a/chat/s/not-a-uuid`)).toBeNull();
    expect(deepseekConversationId(`https://example.com/a/chat/s/${CHAT}`)).toBeNull();
    expect(deepseekConversationId('::not a url')).toBeNull();
    expect(deepseekConversationId(null)).toBeNull();
  });

  it('builds file links for documents and image previews', () => {
    expect(deepseekFileUrl('/f/a.pdf', false, FILES)).toBe(`${FILES}/api/f/a.pdf?ty=r`);
    expect(deepseekFileUrl('/f/a.png?sig=1', true, FILES)).toBe(
      `${FILES}/api/f/a.png?sig=1&ty=p&fmt=jpeg`,
    );
    expect(deepseekFileUrl('https://cdn.example/x', false, FILES)).toBe(
      'https://cdn.example/x?ty=r',
    );
  });

  it('turns seconds into ISO text only for positive numbers', () => {
    expect(isoFromSeconds(86_400)).toBe('1970-01-02T00:00:00.000Z');
    expect(isoFromSeconds(0)).toBeNull();
    expect(isoFromSeconds(null)).toBeNull();
    expect(isoFromSeconds(Number.POSITIVE_INFINITY)).toBeNull();
    expect(() => isoFromSeconds(1e18)).toThrow(RangeError);
  });
});

describe('citations', () => {
  const sources = new Map([
    [1, { url: 'https://a.example', label: 'A [site]' }],
    [2, { url: 'https://b.example', label: 'B' }],
    [3, { url: 'https://a.example', label: 'Same as A' }],
  ]);

  it('replaces a run of marks with a parenthesised list of links', () => {
    expect(linkCitations('Fact[citation:1][citation:2].', sources)).toBe(
      'Fact ([A \\[site\\]](https://a.example), [B](https://b.example)).',
    );
  });

  it('skips unknown and repeated sources, and drops a run with nothing to link', () => {
    expect(linkCitations('x [citation:1][citation:3][citation:9]', sources)).toBe(
      'x ([A \\[site\\]](https://a.example))',
    );
    expect(linkCitations('Nothing[citation:9] here', sources)).toBe('Nothing here');
  });

  it('escapes backslashes in a label too', () => {
    const odd = new Map([[1, { url: 'https://c.example', label: String.raw`a\b` }]]);
    expect(linkCitations('x[citation:1]', odd)).toBe(String.raw`x ([a\\b](https://c.example))`);
  });

  it('adds no space after whitespace or at the start', () => {
    expect(linkCitations('[citation:2] first', sources)).toBe('([B](https://b.example)) first');
    expect(linkCitations('a\n[citation:2]', sources)).toBe('a\n([B](https://b.example))');
  });
});

describe('message tree', () => {
  it('shows the path to the current message and keeps other limbs as branches', () => {
    const messages = [
      message(1, null),
      message(2, 1),
      message(3, 2),
      message(4, 3),
      message(5, 2, { inserted_at: 1_770_000_100 }),
      message(6, 5),
      message(7, null, { inserted_at: 1_770_000_200 }),
    ];
    const { chat_session, chat_messages } = parsed(messages, { current_message_id: 4 });
    const tree = growTree(chat_session, chat_messages);
    expect(tree.visible.map((m) => m.message_id)).toEqual([1, 2, 3, 4]);
    expect(tree.limbs.map((l) => [l.from, l.messages.map((m) => m.message_id)])).toEqual([
      [2, [5, 6]],
      [null, [7]],
    ]);
  });

  it('uses the newest leaf when the session names no valid current message', () => {
    const { chat_session, chat_messages } = parsed(
      [message(1, null), message(2, 1), message(3, 1, { inserted_at: 1_780_000_000 })],
      { current_message_id: 99 },
    );
    const tree = growTree(chat_session, chat_messages);
    expect(tree.visible.map((m) => m.message_id)).toEqual([1, 3]);
    expect(tree.limbs.map((l) => [l.from, l.messages.map((m) => m.message_id)])).toEqual([
      [1, [2]],
    ]);
  });

  it('treats a parent that does not exist as the top, and survives a loop', () => {
    const lonely = parsed([message(5, 404)]);
    expect(growTree(lonely.chat_session, lonely.chat_messages).visible).toHaveLength(1);
    const loop = parsed([message(1, 2), message(2, 1)], { current_message_id: 1 });
    const tree = growTree(loop.chat_session, loop.chat_messages);
    expect(tree.visible.map((m) => m.message_id)).toEqual([2, 1]);
    expect(tree.limbs).toEqual([]);
  });

  it('is empty without messages', () => {
    const none = parsed([]);
    expect(growTree(none.chat_session, none.chat_messages)).toEqual({ visible: [], limbs: [] });
  });

  it('names the mode from the model and from thinking and search on answers only', () => {
    const answers = [
      message(1, null, { thinking_enabled: true, search_enabled: true }),
      message(2, 1, { thinking_enabled: true }),
    ];
    const { chat_session, chat_messages } = parsed(answers, { model_type: 'expert' });
    expect(modeOf(chat_session, chat_messages)).toBe('expert, DeepThink');
    const plain = parsed([message(2, null, { search_enabled: true })], { model_type: 'default' });
    expect(modeOf(plain.chat_session, plain.chat_messages)).toBe('Search');
    const bare = parsed([message(1, null)], { model_type: null });
    expect(modeOf(bare.chat_session, bare.chat_messages)).toBeNull();
  });
});

describe('one message', () => {
  const convert = (fragments: unknown[], over: Record<string, unknown> = {}) =>
    toMessage(parsed([message(2, null, { fragments, ...over })]).chat_messages[0]!, FILES);

  it('turns fragments into blocks, linking citations from any fragment', () => {
    const turn = convert([
      { type: 'THINK', content: '  pondering \n', elapsed_secs: 3 },
      { type: 'THINK', content: '   ', elapsed_secs: 1 },
      { type: 'THINK', content: 'quick', elapsed_secs: 0 },
      {
        type: 'SEARCH',
        results: [
          { url: 'https://m.example', title: 'Moon', site_name: 'M', cite_index: 1 },
          { url: '', title: 'empty', cite_index: 2 },
        ],
      },
      { type: 'RESPONSE', content: ' It is round[citation:1][citation:2]. ' },
      { type: 'TEMPLATE_RESPONSE', content: ' busy ' },
      { type: 'TIP', content: 'skip me' },
      { type: 'WEIRD', content: 'x' },
      { type: '', content: 'x' },
    ]);
    expect(turn).toMatchObject({
      id: '2',
      role: 'assistant',
      createdAt: '2026-02-02T02:40:02.000Z',
    });
    expect(turn.blocks).toEqual([
      { type: 'thinking', markdown: 'pondering', seconds: 3 },
      { type: 'thinking', markdown: 'quick' },
      { type: 'web-search', query: '', results: [{ title: 'Moon', url: 'https://m.example' }] },
      { type: 'text', markdown: 'It is round ([M](https://m.example)).' },
      { type: 'text', markdown: '*busy*' },
      { type: 'unreadable', kind: 'WEIRD' },
      { type: 'unreadable', kind: 'unknown' },
    ]);
  });

  it('keeps the user text as typed and skips blank requests', () => {
    expect(convert([{ type: 'REQUEST', content: '  hi  \n' }], { role: 'USER' }).blocks).toEqual([
      { type: 'text', markdown: '  hi  \n' },
    ]);
    expect(convert([{ type: 'REQUEST', content: ' \n' }]).blocks).toEqual([]);
    expect(convert([{ type: 'REQUEST', content: 5 }]).blocks).toEqual([]);
  });

  it('puts every search hit in one block at the first search, without repeats', () => {
    const turn = convert([
      { type: 'SEARCH', results: [{ url: 'https://a.example', title: '', site_name: 'Site' }] },
      { type: 'RESPONSE', content: 'between' },
      { type: 'SEARCH', results: [{ url: 'https://a.example' }, { url: 'https://b.example' }] },
    ]);
    expect(turn.blocks).toEqual([
      {
        type: 'web-search',
        query: '',
        results: [
          { title: 'Site', url: 'https://a.example' },
          { title: 'https://b.example', url: 'https://b.example' },
        ],
      },
      { type: 'text', markdown: 'between' },
    ]);
    expect(
      convert([
        { type: 'SEARCH', results: [] },
        { type: 'RESPONSE', content: 'x' },
      ]).blocks,
    ).toEqual([{ type: 'text', markdown: 'x' }]);
  });

  it('describes uploaded files: documents, previews of pictures and missing ones', () => {
    const turn = convert([
      {
        type: 'FILE',
        files: [
          { id: 'f1', file_name: 'notes.pdf', file_size: 120, signed_path: '/f/notes' },
          { id: 'f2', file_name: 'shot', file_size: 9, is_image: true, signed_path: '/f/shot' },
          { id: 'f3', file_name: '', file_size: 0 },
        ],
      },
    ]);
    expect(turn.attachments).toEqual([
      {
        id: 'f1',
        name: 'notes.pdf',
        size: 120,
        origin: 'user-upload',
        source: { kind: 'url', url: `${FILES}/api/f/notes?ty=r` },
      },
      {
        id: 'f2',
        name: 'shot.jpg',
        mime: 'image/jpeg',
        origin: 'user-upload',
        source: { kind: 'url', url: `${FILES}/api/f/shot?ty=p&fmt=jpeg` },
        note: 'preview',
      },
      { id: 'f3', name: 'f3', origin: 'user-upload', source: null, note: 'unavailable' },
    ]);
  });

  it('marks only unfinished assistant messages as incomplete', () => {
    expect(convert([], { status: 'INCOMPLETE' }).incomplete).toBe(true);
    expect(convert([], { status: 'INCOMPLETE', role: 'USER' }).incomplete).toBeUndefined();
    expect(convert([], { role: 'other' }).role).toBe('user');
  });

  it('loses a fragment list that holds one unreadable item, but not the message', () => {
    const turn = convert([{ type: 'RESPONSE', content: 'x' }, 'junk']);
    expect(turn.blocks).toEqual([]);
  });
});

describe('DeepseekAdapter', () => {
  it('reads the id of the chat open in the tab', () => {
    expect(adapterOver(() => null).adapter.getCurrentConversationId()).toBe(CHAT);
  });

  it('lists chats, sending the token and following pages until nothing new turns up', async () => {
    const first = [
      session('s1', { pinned: true, updated_at: 30 }),
      session('s2', { updated_at: 20 }),
    ];
    const second = [session('s2', { updated_at: 20 }), session('s3', { updated_at: 10 })];
    const { adapter, requests } = adapterOver((url) => {
      const cursor = url.searchParams.get('lte_cursor.updated_at');
      if (!cursor) return envelope({ chat_sessions: first, has_more: true });
      return envelope({ chat_sessions: second, has_more: false });
    });
    const progress: number[] = [];
    const list = await adapter.listConversations((n) => progress.push(n));
    expect(list.conversations.map((c) => c.id)).toEqual(['s1', 's2', 's3']);
    expect(list.conversations[0]).toEqual({
      id: 's1',
      platform: 'deepseek',
      title: 'Moon facts',
      createdAt: '2026-02-02T02:40:00.000Z',
      updatedAt: '1970-01-01T00:00:30.000Z',
      url: `${ORIGIN}/a/chat/s/s1`,
    });
    expect(progress).toEqual([2, 3]);
    expect(requests.map((r) => r.url.search)).toEqual([
      '?count=100&lte_cursor.pinned=false',
      '?count=100&lte_cursor.pinned=false&lte_cursor.updated_at=20',
    ]);
    expect(new Headers(requests[0]!.init?.headers).get('authorization')).toBe('Bearer secret');
    expect(requests[0]!.init?.credentials).toBe('include');
  });

  it('stops after a page when asked, reporting how far it got', async () => {
    const { adapter } = adapterOver(() =>
      envelope({ chat_sessions: [session('s1'), session('s2')], has_more: true }),
    );
    let asked = 0;
    const list = await adapter.listConversations(undefined, () => ++asked > 0);
    expect(list.conversations).toHaveLength(2);
    expect(list.incomplete).toEqual({ loaded: 2, stopped: true });
  });

  it('stops when a page brings nothing new', async () => {
    const { adapter, requests } = adapterOver(() =>
      envelope({ chat_sessions: [session('same')], has_more: true }),
    );
    expect((await adapter.listConversations()).conversations).toHaveLength(1);
    expect(requests).toHaveLength(2);
  });

  it('refuses without a token before sending anything', async () => {
    const { adapter, requests } = adapterOver(() => envelope({}), null);
    await expect(adapter.listConversations()).rejects.toMatchObject({
      name: 'HttpError',
      status: 401,
    });
    expect(requests).toEqual([]);
  });

  it('maps the token code to 401 and waits out the too-often code', async () => {
    const rejected = adapterOver(() => ({ code: 40003, msg: 'bad token', data: null }));
    await expect(rejected.adapter.listConversations()).rejects.toMatchObject({ status: 401 });

    let busy = 2;
    const recovers = adapterOver(() =>
      busy-- > 0
        ? { code: 40029, msg: 'slow down', data: null }
        : envelope({ chat_sessions: [], has_more: false }),
    );
    await recovers.adapter.listConversations();
    expect(recovers.sleeps).toEqual([2000, 4000]);

    const hopeless = adapterOver(() => ({ code: 40029, msg: '', data: null }));
    await expect(hopeless.adapter.listConversations()).rejects.toMatchObject({ status: 429 });
    expect(hopeless.sleeps).toEqual([2000, 4000, 8000, 16000]);
  });

  it('reports other refusals with their codes', async () => {
    const outer = adapterOver(() => ({ code: 7, msg: 'nope', data: null }));
    await expect(outer.adapter.listConversations()).rejects.toMatchObject({
      name: 'RefusedError',
      message: 'chat.deepseek.com refused fetch_page: 7 nope',
      bizCode: 7,
      bizMsg: 'nope',
    });
    const inner = adapterOver(() => envelope(null, { data: { biz_code: 9, biz_msg: 'why' } }));
    await expect(inner.adapter.listConversations()).rejects.toMatchObject({
      bizCode: 9,
      bizMsg: 'why',
    });
  });

  it('fails with a format error naming the first wrong field', async () => {
    const { adapter } = adapterOver(() =>
      envelope({ chat_sessions: [session('a'), { title: 'x' }] }),
    );
    await expect(adapter.listConversations()).rejects.toMatchObject({
      constructor: PlatformFormatError,
      path: 'fetch_page.chat_sessions.1.id',
    });
    const noCode = adapterOver(() => ({ msg: 'x' }));
    await expect(noCode.adapter.listConversations()).rejects.toMatchObject({
      path: 'fetch_page.code',
    });
  });

  it('reads a conversation with branches, mode and the requested id in its address', async () => {
    const { adapter, requests } = adapterOver(() =>
      envelope({
        chat_session: session(CHAT, { model_type: 'expert', current_message_id: 2 }),
        chat_messages: [
          message(1, null),
          message(2, 1, { thinking_enabled: true }),
          message(3, 1, { inserted_at: 1_780_000_000 }),
        ],
      }),
    );
    const chat = await adapter.getConversation(CHAT);
    expect(requests[0]!.url.search).toBe(`?chat_session_id=${CHAT}`);
    expect(chat).toMatchObject({
      id: CHAT,
      platform: 'deepseek',
      title: 'Moon facts',
      url: `${ORIGIN}/a/chat/s/${CHAT}`,
      model: 'expert, DeepThink',
    });
    expect(chat.messages.map((m) => m.id)).toEqual(['1', '2']);
    expect(chat.branches.map((b) => [b.forkAfterMessageId, b.messages.map((m) => m.id)])).toEqual([
      ['1', ['3']],
    ]);
  });

  it('turns an unknown chat session into ChatNotFoundError and passes other refusals on', async () => {
    const missing = adapterOver(() =>
      envelope(null, { data: { biz_code: 40001, biz_msg: 'Chat Session not found' } }),
    );
    await expect(missing.adapter.getConversation('gone')).rejects.toBeInstanceOf(ChatNotFoundError);
    const other = adapterOver(() => envelope(null, { data: { biz_code: 5, biz_msg: 'busy' } }));
    await expect(other.adapter.getConversation('x')).rejects.toMatchObject({
      name: 'RefusedError',
    });
  });

  it('renews a file link, or gives null when the file has no signed path', async () => {
    const files = [
      { id: 'a b', file_name: 'x.png', is_image: true, signed_path: '/f/x' },
      { id: 'other', signed_path: '/f/other' },
    ];
    const { adapter, requests } = adapterOver(() => envelope({ files }));
    expect(await adapter.fileLink(CHAT, 'a b')).toBe(`${FILES}/api/f/x?ty=p&fmt=jpeg`);
    expect(requests[0]!.url.search).toBe('?file_ids=a+b');
    expect(await adapter.fileLink(CHAT, 'missing')).toBeNull();
    const bare = adapterOver(() => envelope({ files: [{ id: 'z', signed_path: '' }] }));
    expect(await bare.adapter.fileLink(CHAT, 'z')).toBeNull();
    const none = adapterOver(() => ({ code: 0, msg: '', data: null }));
    await expect(none.adapter.fileLink(CHAT, 'z')).rejects.toMatchObject({ path: 'fetch_files' });
  });
});
