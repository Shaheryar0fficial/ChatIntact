import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatgptAdapter, projectOf } from '../../src/adapters/chatgpt/adapter';
import {
  canvasExtension,
  canvasFileName,
  canvasLanguage,
  canvasTitle,
  slugify,
  TextdocReplay,
  writingBlockText,
} from '../../src/adapters/chatgpt/canvas';
import { cleanAnswer, flattenLayout, sandboxPaths } from '../../src/adapters/chatgpt/clean';
import { normalizeConversation } from '../../src/adapters/chatgpt/normalize';
import { RequestPacer } from '../../src/adapters/chatgpt/pacing';
import { chatgptConversationId, chatgptProjectId } from '../../src/adapters/chatgpt/urls';
import { conversationSchema } from '../../src/adapters/chatgpt/wire';
import { ChatNotFoundError, PlatformFormatError } from '../../src/adapters/errors';

const ORIGIN = 'https://chatgpt.com';
const CHAT = '11111111-2222-4333-8444-555555555555';
const PROJECT = `g-p-${'ab12'.repeat(8)}`;

afterEach(() => {
  vi.restoreAllMocks();
});

/* ------------------------------------------------------------------ made-up data */

interface NodeSpec {
  parent: string | null;
  role?: string;
  type?: string;
  parts?: unknown[];
  time?: number | null;
  recipient?: string;
  text?: string;
  metadata?: Record<string, unknown>;
  name?: string | null;
  children?: string[];
}

/** A conversation answer from a short list of nodes; children are worked out from parents. */
function conversation(nodes: Record<string, NodeSpec>, extra: Record<string, unknown> = {}) {
  const mapping: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(nodes)) {
    const kids = Object.entries(nodes)
      .filter(([, other]) => other.parent === key)
      .map(([id]) => id);
    mapping[key] = {
      id: key,
      parent: spec.parent,
      children: spec.children ?? kids,
      message: {
        id: key,
        author: { role: spec.role ?? 'assistant', name: spec.name ?? null },
        create_time: spec.time === undefined ? 1_770_000_000 : spec.time,
        content: {
          content_type: spec.type ?? 'text',
          parts: spec.parts ?? [`text of ${key}`],
          ...(spec.text === undefined ? {} : { text: spec.text }),
        },
        metadata: spec.metadata ?? {},
        ...(spec.recipient === undefined ? {} : { recipient: spec.recipient }),
      },
    };
  }
  return {
    conversation_id: CHAT,
    title: 'A chat',
    create_time: 1_770_000_000,
    update_time: 1_770_000_600,
    current_node: null,
    ...extra,
    mapping,
  };
}

const read = (answer: unknown, versions: 'latest' | 'all' = 'latest') =>
  normalizeConversation(conversationSchema.parse(answer), `${ORIGIN}/c/${CHAT}`, {
    artifactVersions: versions,
  });

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

type Handler = (url: URL, init: RequestInit | undefined) => unknown;

/** An adapter over a fake server; `handler` returns a body, or a Response for a status. */
function serverWith(handler: Handler, opts: { page?: string; sleeps?: number[] } = {}) {
  const requests: { url: URL; init: RequestInit | undefined }[] = [];
  const sleeps = opts.sleeps ?? [];
  const fetchFn = vi.fn((address: string, init?: RequestInit) => {
    const url = new URL(address);
    requests.push({ url, init });
    if (url.pathname === '/api/auth/session')
      return Promise.resolve(reply({ accessToken: 'tok-1' }));
    const answer = handler(url, init);
    return Promise.resolve(answer instanceof Response ? answer : reply(answer));
  });
  const adapter = new ChatgptAdapter(fetchFn, () => opts.page ?? `${ORIGIN}/c/${CHAT}`, ORIGIN, {
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    minGapMs: 0,
  });
  return { adapter, requests, sleeps, fetchFn };
}

const listItem = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Chat ${id}`,
  create_time: 1_770_000_000,
  update_time: '2026-02-03T04:05:06.000Z',
  ...over,
});

/* ------------------------------------------------------------------ addresses */

describe('ChatGPT addresses', () => {
  it('finds the chat id in several kinds of path, lower-cased', () => {
    expect(chatgptConversationId(`${ORIGIN}/c/${CHAT.toUpperCase()}`)).toBe(CHAT);
    expect(chatgptConversationId(`${ORIGIN}/g/g-x/c/${CHAT}/`)).toBe(CHAT);
    expect(chatgptConversationId(`${ORIGIN}/g/${PROJECT}-slug/c/${CHAT}?x=1`)).toBe(CHAT);
    expect(chatgptConversationId(`${ORIGIN}/c/${CHAT}0`)).toBeNull();
    expect(chatgptConversationId(`${ORIGIN}/abc/${CHAT}`)).toBeNull();
    expect(chatgptConversationId(`https://www.chatgpt.com/c/${CHAT}`)).toBeNull();
    expect(chatgptConversationId('not a url')).toBeNull();
    expect(chatgptConversationId(null)).toBeNull();
  });

  it('finds the project id on a project page', () => {
    expect(chatgptProjectId(`${ORIGIN}/g/${PROJECT}`)).toBe(PROJECT);
    expect(chatgptProjectId(`${ORIGIN}/g/${PROJECT.toUpperCase()}/project`)).toBe(PROJECT);
    expect(chatgptProjectId(`${ORIGIN}/g/${PROJECT}-my-notes/project`)).toBe(PROJECT);
    expect(chatgptProjectId(`${ORIGIN}/g/${PROJECT}0`)).toBeNull();
    expect(chatgptProjectId(`${ORIGIN}/g/g-p-short`)).toBeNull();
    expect(chatgptProjectId(`https://example.com/g/${PROJECT}`)).toBeNull();
  });
});

/* ------------------------------------------------------------------ pacing */

describe('RequestPacer', () => {
  it('lets the first request go at once and spaces the next ones by the gap', async () => {
    let now = 10_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const sleeps: number[] = [];
    const pacer = new RequestPacer(500, (ms) => {
      sleeps.push(ms);
      now += ms;
      return Promise.resolve();
    });
    await pacer.takeTurn();
    now += 100;
    await pacer.takeTurn();
    now += 900;
    await pacer.takeTurn();
    expect(sleeps).toEqual([400]);
  });

  it('doubles the gap after a 429, up to 16 s, and eases back after calm answers', async () => {
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const sleeps: number[] = [];
    const pacer = new RequestPacer(0, (ms) => {
      sleeps.push(ms);
      now += ms;
      return Promise.resolve();
    });
    await pacer.takeTurn();
    for (let i = 0; i < 6; i++) {
      pacer.observe(429);
      await pacer.takeTurn();
    }
    expect(sleeps).toEqual([1000, 2000, 4000, 8000, 16000, 16000]);
    for (let i = 0; i < 20; i++) pacer.observe(200);
    sleeps.length = 0;
    await pacer.takeTurn();
    expect(sleeps).toEqual([8000]);
  });
});

/* ------------------------------------------------------------------ cleaning text */

describe('answer cleaning', () => {
  const sources = new Map([
    ['search0', { title: 'Zero', url: 'https://zero.example', attribution: null }],
    ['search1', { title: 'One', url: 'https://one.example', attribution: 'Site [1]' }],
    ['news2', { title: 'Same', url: 'https://one.example', attribution: null }],
  ]);
  const context = (over: Partial<Parameters<typeof cleanAnswer>[1]> = {}) => ({
    sources,
    references: [],
    writingBlock: () => '',
    ...over,
  });

  it('takes layout tags out and puts their text on lines of its own', () => {
    const rich = [
      '<row>',
      '<text>Hello</text>',
      '</row>',
      'after',
      '```',
      '<box>kept</box>',
      '```',
    ];
    expect(flattenLayout(rich.join('\n'))).toBe(
      ['', '', 'Hello', '', '', 'after', '```', '<box>kept</box>', '```'].join('\n'),
    );
    // Outside a row or box, the tags go but the line stays on one line.
    expect(flattenLayout('plain <text>one</text> line')).toBe('plain one line');
  });

  it('turns a Cite tag into links, each address once', () => {
    const text =
      'Fact <Cite refs={["turn0search0","turn0search1","turn1news2","turn0search9"]} />.';
    expect(cleanAnswer(text, context())).toBe(
      'Fact ([Zero](https://zero.example), [Site \\[1\\]](https://one.example)).',
    );
    expect(cleanAnswer('x <Cite refs={[1]} /> y', context())).toBe('x  y');
  });

  it('reads Entity and FileCite tags and the private-use marks', () => {
    const text = [
      'a <Entity name="x" value="Paris"/> b',
      '<FileCite file="f"/>c',
      'd citeturn0search0turn0search1 e',
      'f entity["place","Rome","x"] g',
      'h otherjunk i',
    ].join('\n');
    expect(cleanAnswer(text, context())).toBe(
      [
        'a Paris b',
        'c',
        'd ([Zero](https://zero.example), [Site \\[1\\]](https://one.example)) e',
        'f Rome g',
        'h  i',
      ].join('\n'),
    );
  });

  it('replaces matched references that carry a private-use mark', () => {
    const references = [
      { type: 'x', matched_text: 'citet', alt: ' alt text ', items: [] },
      {
        type: 'y',
        matched_text: 'q',
        alt: null,
        items: [
          { title: 'T', url: 'https://t.example', attribution: null },
          { title: '', url: '', attribution: null },
        ],
      },
    ].map((r) => ({ ...r }));
    const text = 'one citet two q three';
    expect(cleanAnswer(text, context({ references }))).toBe(
      'one alt text two ([T](https://t.example)) three',
    );
  });

  it('hands writing blocks to the hook and unwraps sandbox links', () => {
    const seen: unknown[] = [];
    const out = cleanAnswer(
      'x <WritingBlock id="w1" variant="code">inner  </WritingBlock> [file.csv](sandbox:/mnt/data/file.csv) y\n\n\n\nz   \t',
      context({
        writingBlock: (id, variant, inner) => {
          seen.push([id, variant, inner]);
          return '[block]';
        },
      }),
    );
    expect(seen).toEqual([['w1', 'code', 'inner  ']]);
    expect(out).toBe('x [block] file.csv y\n\nz');
  });

  it('lists sandbox paths from links first, then from quoted mentions, without repeats', () => {
    const text = [
      '[a](sandbox:/mnt/a.txt) "sandbox:/mnt/b.txt" and `sandbox:/mnt/a.txt` and \'sandbox:/mnt/c.txt\'',
      '[again](sandbox:/mnt/a.txt)',
    ].join(' ');
    expect(sandboxPaths(text)).toEqual(['/mnt/a.txt', '/mnt/b.txt', '/mnt/c.txt']);
  });
});

/* ------------------------------------------------------------------ canvases */

describe('canvas files', () => {
  it('slugifies titles', () => {
    expect(slugify('  Hello, Wörld! 2026 ')).toBe('hello-wörld-2026');
    expect(slugify('***')).toBe('artifact');
    expect(slugify('a'.repeat(59) + ' b')).toBe('a'.repeat(59));
  });

  it('names the language, extension and file of a canvas', () => {
    expect(canvasLanguage('code/Python')).toBe('python');
    expect(canvasLanguage('document')).toBeNull();
    expect(canvasLanguage('code')).toBeNull();
    expect(canvasExtension('code/typescript')).toBe('ts');
    expect(canvasExtension('code/brainfuck')).toBe('txt');
    expect(canvasExtension('code')).toBe('txt');
    expect(canvasExtension('document')).toBe('md');
    expect(canvasFileName('My Plan', 'code/react', 3)).toBe('canvas-my-plan-v3.jsx');
    expect(canvasFileName('', null, null)).toBe('canvas-canvas.md');
  });

  it('takes a title from the first line with text', () => {
    expect(canvasTitle('\n\n## Big idea  \nmore')).toBe('Big idea');
    expect(canvasTitle('# \n\n')).toBe('');
    expect(canvasTitle('x'.repeat(80))).toHaveLength(60);
  });

  it('writes code blocks in a fence and documents as they are', () => {
    const block = { content: 'print(1)\n\n', variant: 'code', title: null, language: 'python' };
    expect(writingBlockText(block, 'code', 'ignored')).toBe('```python\nprint(1)\n```');
    expect(writingBlockText(undefined, 'document', 'plain text')).toBe('plain text');
    expect(writingBlockText(undefined, 'code/js', 'x')).toBe('```js\nx\n```');
  });

  it('replays create and update calls into versions', () => {
    const call = (id: string, recipient: string, input: unknown) =>
      ({
        id,
        author: { role: 'assistant', name: null },
        create_time: null,
        content: {
          content_type: 'code',
          parts: [],
          text: JSON.stringify(input),
          thoughts: [],
          language: null,
        },
        metadata: {},
        recipient,
      }) as never;
    const replay = new TextdocReplay([
      call('m1', 'canmore.create_textdoc', { name: 'Doc', type: 'code/python', content: 'a b a' }),
      call('m2', 'canmore.update_textdoc', {
        updates: [
          { pattern: 'a', replacement: '$&x', multiple: true },
          { pattern: '(', replacement: 'z' },
          7,
        ],
      }),
      call('m3', 'canmore.update_textdoc', { updates: [] }),
      call('m4', 'canmore.other', {}),
    ]);
    expect(replay.versionOf('m1')).toMatchObject({ title: 'Doc', version: 1, content: 'a b a' });
    expect(replay.versionOf('m2')).toMatchObject({ version: 2, content: '$&x b $&x' });
    expect(replay.versionOf('m3')).toMatchObject({ version: 3 });
    expect(replay.versionOf('m4')).toBeUndefined();
    expect([replay.isNewest('m1'), replay.isNewest('m2'), replay.isNewest('m3')]).toEqual([
      false,
      false,
      true,
    ]);
  });
});

/* ------------------------------------------------------------------ projects */

describe('projectOf', () => {
  it('reads a sidebar item and a project detail', () => {
    const gizmo = {
      id: PROJECT,
      display: { name: '  Trip  ', description: ' Plans ' },
      instructions: ' Be brief ',
      created_at: '2026-01-01T00:00:00Z',
      short_url: 'g-p-short',
    };
    const item = { gizmo: { gizmo, files: [{ id: 'f' }] } };
    expect(projectOf(item)).toEqual({
      id: PROJECT,
      name: 'Trip',
      description: 'Plans',
      instructions: 'Be brief',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: null,
      shortUrl: 'g-p-short',
      files: [{ id: 'f' }],
    });
    expect(projectOf({ gizmo: { id: 'g-p-x', name: 'Only name' }, files: [1] })).toMatchObject({
      name: 'Only name',
      shortUrl: 'g-p-x',
      files: [1],
    });
    expect(projectOf({ gizmo: { id: 'g-p-x', display: { name: 5 }, name: 'Skipped' } })?.name).toBe(
      'g-p-x',
    );
  });

  it('gives nothing for odd entries', () => {
    expect(projectOf(null)).toBeNull();
    expect(projectOf({})).toBeNull();
    expect(projectOf({ gizmo: { id: '' } })).toBeNull();
    expect(projectOf({ gizmo: { gizmo: { id: 7 } } })).toBeNull();
  });
});

/* ------------------------------------------------------------------ the message tree */

describe('reading a conversation', () => {
  it('shows the current path, hides system and hidden messages, and keeps other tips as branches', () => {
    const answer = conversation(
      {
        sys: { parent: null, role: 'system' },
        u1: { parent: 'sys', role: 'user', parts: ['Hello'], time: 1_770_000_001 },
        a1: { parent: 'u1', metadata: { model_slug: 'gpt-x' }, time: 1_770_000_002 },
        u2: { parent: 'a1', role: 'user', parts: ['More'], time: 1_770_000_003 },
        a2: { parent: 'u2', metadata: { model_slug: 'gpt-y' }, time: 1_770_000_004 },
        u3: { parent: 'a1', role: 'user', parts: ['Other'], time: 1_770_000_010 },
        a3: { parent: 'u3', time: 1_770_000_011 },
        h1: { parent: 'a3', metadata: { is_visually_hidden_from_conversation: true } },
      },
      { current_node: 'a2' },
    );
    const { conversation: chat } = read(answer);
    expect(chat.messages.map((m) => [m.id, m.role])).toEqual([
      ['u1', 'user'],
      ['a1', 'assistant'],
      ['u2', 'user'],
      ['a2', 'assistant'],
    ]);
    expect(chat.model).toBe('gpt-y');
    expect(chat.branches).toHaveLength(1);
    expect(chat.branches[0]).toMatchObject({ forkAfterMessageId: 'a1' });
    expect(chat.branches[0]!.messages.map((m) => m.id)).toEqual(['u3', 'a3']);
    expect(chat).toMatchObject({
      id: CHAT,
      platform: 'chatgpt',
      title: 'A chat',
      createdAt: '2026-02-02T02:40:00.000Z',
      url: `${ORIGIN}/c/${CHAT}`,
    });
  });

  it('follows the newest tip when no current node is named', () => {
    const answer = conversation({
      u1: { parent: null, role: 'user', time: 1 },
      a1: { parent: 'u1', time: 5 },
      a2: { parent: 'u1', time: 9 },
    });
    expect(read(answer).conversation.messages.map((m) => m.id)).toEqual(['u1', 'a2']);
  });

  it('joins consecutive non-user messages into one answer with its own id and time', () => {
    const answer = conversation(
      {
        u1: { parent: null, role: 'user', parts: ['Q'] },
        t1: { parent: 'u1', time: 100, type: 'thoughts', parts: [], metadata: {} },
        a1: { parent: 't1', time: 200, parts: ['Answer'] },
      },
      { current_node: 'a1' },
    );
    const { messages } = read(answer).conversation;
    expect(messages).toHaveLength(2);
    expect(messages[1]).toMatchObject({ id: 'a1', createdAt: '1970-01-01T00:01:40.000Z' });
  });

  it('writes thinking, tool calls, searches and generated files into an answer', () => {
    const search = {
      search_result_groups: [
        {
          entries: [
            {
              url: 'https://a.example',
              title: 'A',
              attribution: 'Alpha',
              ref_id: { ref_type: 'search', ref_index: 0 },
            },
            { url: '', title: 'no url' },
          ],
        },
      ],
    };
    const answer = conversation(
      {
        u1: { parent: null, role: 'user', parts: ['Find'] },
        th: {
          parent: 'u1',
          type: 'thoughts',
          parts: [],
        },
        rc: {
          parent: 'th',
          type: 'reasoning_recap',
          parts: ['Thought'],
          metadata: { finished_duration_sec: 12 },
        },
        w: {
          parent: 'rc',
          type: 'code',
          recipient: 'web.run',
          text: '{"search_query":[{"q":"cats"}],"query":"dogs"}',
        },
        tool: { parent: 'w', role: 'tool', metadata: search },
        py: { parent: 'tool', type: 'code', recipient: 'python', text: 'print(1)' },
        out: { parent: 'py', role: 'tool', type: 'execution_output', text: '1\n' },
        gen: {
          parent: 'out',
          role: 'tool',
          name: 'dalle',
          parts: [
            {
              content_type: 'image_asset_pointer',
              asset_pointer: 'sediment://file_9',
              mime_type: 'image/jpeg',
              size_bytes: 5,
            },
          ],
          metadata: { image_gen_title: ' Sunset ' },
        },
        skip: { parent: 'gen', type: 'code', recipient: 'all.x', text: '{"skipped_a":1}' },
        a1: {
          parent: 'skip',
          parts: ['Answer <Cite refs={["turn0search0"]} /> see [r.csv](sandbox:/mnt/data/r.csv)'],
          metadata: search,
        },
      },
      { current_node: 'a1' },
    );
    const turn = read(answer).conversation.messages[1]!;
    expect(turn.blocks).toEqual([
      {
        type: 'web-search',
        query: 'cats; dogs',
        results: [{ title: 'A', url: 'https://a.example' }],
      },
      {
        type: 'tool-call',
        name: 'python',
        input: 'print(1)',
        inputLanguage: 'python',
        output: '1\n',
      },
      { type: 'text', markdown: 'Answer ([Alpha](https://a.example)) see r.csv' },
    ]);
    expect(turn.attachments.map((a) => [a.id, a.name, a.origin])).toEqual([
      ['gen:file_9', 'Sunset.jpg', 'image'],
      ['a1:/mnt/data/r.csv', 'r.csv', 'model-generated'],
    ]);
  });

  it('puts the thinking time on the first thinking block', () => {
    const answer = conversation(
      {
        u1: { parent: null, role: 'user' },
        t: {
          parent: 'u1',
          type: 'thoughts',
          parts: [],
        },
        r: { parent: 't', type: 'reasoning_recap', metadata: { finished_duration_sec: 7 } },
        a: { parent: 'r' },
      },
      { current_node: 'a' },
    );
    const mapping = answer.mapping as Record<
      string,
      { message: { content: Record<string, unknown> } }
    >;
    mapping.t!.message.content.thoughts = [
      { summary: ' Plan ', content: ' steps ' },
      { summary: 'Only title', content: ' ' },
    ];
    const blocks = read(answer).conversation.messages[1]!.blocks;
    expect(blocks[0]).toEqual({
      type: 'thinking',
      markdown: '**Plan**\n\nsteps\n\nOnly title',
      seconds: 7,
    });
  });

  it('describes user uploads and pictures, and unreadable content', () => {
    const answer = conversation(
      {
        u1: {
          parent: null,
          role: 'user',
          parts: [
            'Look',
            {
              content_type: 'image_asset_pointer',
              asset_pointer: 'file-service://file_1',
              mime_type: 'image/webp',
              size_bytes: 3,
            },
          ],
          metadata: {
            attachments: [
              { id: 'f1', name: '', mime_type: 'application/pdf', size: 0 },
              { id: 'f2', name: 'x.txt', size: 10 },
            ],
          },
        },
        a1: { parent: 'u1', type: 'mystery', parts: [] },
      },
      { current_node: 'a1' },
    );
    const { messages } = read(answer).conversation;
    expect(messages[0]!.attachments).toEqual([
      { id: 'u1:f1', name: 'f1', mime: 'application/pdf', origin: 'user-upload', source: null },
      { id: 'u1:f2', name: 'x.txt', size: 10, origin: 'user-upload', source: null },
      {
        id: 'u1:file_1',
        name: 'image-1.webp',
        mime: 'image/webp',
        size: 3,
        origin: 'user-upload',
        source: null,
      },
    ]);
    expect(messages[1]!.blocks).toEqual([{ type: 'unreadable', kind: 'mystery' }]);
  });

  it('makes canvas files from tool calls and from writing blocks', () => {
    const create = JSON.stringify({ name: 'Plan', type: 'document', content: 'v1' });
    const update = JSON.stringify({ updates: [{ pattern: 'v1', replacement: 'v2' }] });
    const answer = conversation(
      {
        u1: { parent: null, role: 'user' },
        c1: { parent: 'u1', type: 'code', recipient: 'canmore.create_textdoc', text: create },
        c2: { parent: 'c1', type: 'code', recipient: 'canmore.update_textdoc', text: update },
        a1: {
          parent: 'c2',
          parts: ['<WritingBlock id="b" variant="document">draft</WritingBlock>'],
          metadata: {
            writing_blocks: {
              b: { content: '# Draft\nbody', variant: 'document', title: null, language: null },
            },
          },
        },
      },
      { current_node: 'a1' },
    );
    const latest = read(answer).conversation.messages[1]!;
    expect(latest.attachments.map((a) => [a.id, a.name])).toEqual([
      ['c2:canvas', 'canvas-plan.md'],
      ['a1:canvas:b', 'canvas-draft.md'],
    ]);
    expect(latest.blocks).toEqual([{ type: 'text', markdown: '# Draft\nbody' }]);
    const all = read(answer, 'all').conversation.messages[1]!;
    expect(all.attachments.map((a) => a.name)).toEqual([
      'canvas-plan-v1.md',
      'canvas-plan-v2.md',
      'canvas-draft.md',
    ]);
    expect(latest.attachments[0]).toMatchObject({
      origin: 'artifact',
      note: 'rebuilt-from-chat',
      source: { kind: 'text', text: 'v2', mime: 'text/plain' },
    });
  });

  it('collects text ChatGPT extracted from an upload', () => {
    const answer = conversation(
      {
        u1: {
          parent: null,
          role: 'user',
          metadata: {
            attachments: [
              { id: 'img', mime_type: 'image/png' },
              { id: 'doc', name: 'a.pdf', mime_type: 'application/pdf' },
            ],
          },
        },
        t1: {
          parent: 'u1',
          role: 'tool',
          type: 'multimodal_text',
          parts: ['header Use ref_id "turn3file0" now', '[L1] first', 'second\n', '[L3] third'],
        },
        a1: { parent: 't1' },
      },
      { current_node: 'a1' },
    );
    const { extracted } = read(answer);
    expect(extracted.get('u1:doc')).toEqual({ text: 'first\nsecond\nthird', complete: true });
  });

  it('fails with the path of the first wrong field', () => {
    const bad = conversation({ u1: { parent: null } });
    delete (bad.mapping as Record<string, { id?: string }>).u1!.id;
    expect(() => conversationSchema.parse(bad)).toThrow();
    const noAuthor = conversation({ u1: { parent: null } });
    delete (noAuthor.mapping as Record<string, { message: { author?: unknown } }>).u1!.message
      .author;
    const result = conversationSchema.safeParse(noAuthor);
    expect(result.success ? [] : result.error.issues[0]!.path).toEqual([
      'mapping',
      'u1',
      'message',
      'author',
    ]);
  });
});

/* ------------------------------------------------------------------ the adapter */

describe('ChatgptAdapter', () => {
  it('reads the open chat id', () => {
    expect(serverWith(() => ({})).adapter.getCurrentConversationId()).toBe(CHAT);
  });

  it('lists history pages that overlap, then archived ones, then projects', async () => {
    const full = Array.from({ length: 100 }, (_, i) => listItem(`c${i}`));
    const last = [listItem('c99'), listItem('late')];
    const { adapter, requests } = serverWith((url) => {
      const path = url.pathname;
      if (path === '/backend-api/conversations') {
        const offset = Number(url.searchParams.get('offset'));
        if (url.searchParams.get('is_archived')) {
          return { items: offset === 0 ? [listItem('old')] : [] };
        }
        return { items: offset === 0 ? full : last };
      }
      if (path === '/backend-api/gizmos/snorlax/sidebar') {
        return {
          items: [{ gizmo: { gizmo: { id: PROJECT, display: { name: 'Trip' } }, files: [] } }],
          cursor: null,
        };
      }
      return { items: [listItem('late', { title: 'In project' }), listItem('p1')], cursor: null };
    });
    const progress: number[] = [];
    const list = await adapter.listConversations((n) => progress.push(n));
    expect(list.conversations).toHaveLength(103);
    expect(list.conversations.find((c) => c.id === 'old')).toMatchObject({ archived: true });
    expect(list.conversations.find((c) => c.id === 'late')).toMatchObject({ project: 'Trip' });
    expect(list.conversations[0]).toEqual({
      id: 'c0',
      platform: 'chatgpt',
      title: 'Chat c0',
      createdAt: '2026-02-02T02:40:00.000Z',
      updatedAt: '2026-02-03T04:05:06.000Z',
      url: `${ORIGIN}/c/c0`,
    });
    const history = requests
      .filter((r) => r.url.pathname === '/backend-api/conversations')
      .map((r) => r.url.search);
    expect(history).toEqual([
      '?offset=0&limit=100&order=updated',
      '?offset=95&limit=100&order=updated',
      '?offset=0&limit=100&order=updated',
      '?offset=0&limit=100&order=updated&is_archived=true',
    ]);
    expect(progress.at(-1)).toBe(103);
    expect(new Headers(requests[1]!.init?.headers).get('authorization')).toBe('Bearer tok-1');
  });

  it('stops between pages once something was read, marking the list incomplete', async () => {
    const { adapter } = serverWith(() => ({ items: [listItem('a'), listItem('b')] }));
    const list = await adapter.listConversations(undefined, () => true);
    expect(list.incomplete).toEqual({ loaded: 2, stopped: true });
    expect(list.conversations).toHaveLength(2);
  });

  it('keeps the list when projects cannot be read, but not when sign-in is refused', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const broken = serverWith((url) =>
      url.pathname === '/backend-api/conversations' ? { items: [listItem('a')] } : reply({}, 404),
    );
    expect((await broken.adapter.listConversations()).conversations).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      '[chatintact]',
      'ChatGPT projects not read',
      expect.any(Error),
    );

    const refused = serverWith((url) =>
      url.pathname === '/backend-api/conversations' ? { items: [] } : reply({}, 403),
    );
    await expect(refused.adapter.listConversations()).rejects.toMatchObject({ status: 403 });
  });

  it('asks for a new token once after a 401, then gives up', async () => {
    let served = 0;
    const { adapter, fetchFn } = serverWith((url) =>
      url.pathname === '/backend-api/conversations' && served++ === 0
        ? reply({}, 401)
        : { items: [] },
    );
    await adapter.listConversations();
    const sessions = fetchFn.mock.calls.filter(([a]) => a.endsWith('/api/auth/session'));
    expect(sessions).toHaveLength(2);

    const always = serverWith(() => reply({}, 401));
    await expect(always.adapter.listConversations()).rejects.toMatchObject({ status: 401 });
  });

  it('refuses without a token, and waits out 429 answers with growing pauses', async () => {
    const empty = new ChatgptAdapter(
      () => Promise.resolve(reply({ accessToken: '' })),
      () => null,
      ORIGIN,
      { sleep: () => Promise.resolve(), minGapMs: 0 },
    );
    await expect(empty.listConversations()).rejects.toMatchObject({
      name: 'HttpError',
      status: 401,
    });

    let busy = 2;
    const sleeps: number[] = [];
    const { adapter } = serverWith(() => (busy-- > 0 ? reply({}, 429) : { items: [] }), { sleeps });
    await adapter.listConversations();
    expect(sleeps.filter((ms) => ms >= 15000)).toEqual([15000, 30000]);
  });

  it('lists projects and reads one with its knowledge and chats', async () => {
    const gizmo = {
      id: PROJECT,
      display: { name: 'Trip', description: 'Plans' },
      instructions: 'Short',
      short_url: 'g-p-trip',
    };
    const { adapter, requests } = serverWith((url) => {
      if (url.pathname === '/backend-api/gizmos/snorlax/sidebar') {
        return {
          items: [
            { gizmo: { gizmo, files: [{ id: 'k1' }] } },
            { gizmo: { gizmo: { id: 'g-custom' } } },
          ],
          cursor: null,
        };
      }
      if (url.pathname.endsWith('/conversations'))
        return { items: [listItem('pc1')], cursor: null };
      if (url.pathname.includes('/files/download/')) {
        return url.pathname.endsWith('k2')
          ? { status: 'error', error_code: 'gone' }
          : { status: 'success', download_url: '/files/k1.pdf' };
      }
      return {
        gizmo,
        files: [
          { file_id: 'k1', name: 'a.pdf', type: 'application/pdf', size: 0 },
          { id: 'k2' },
          'junk',
        ],
      };
    });
    const [summary] = await adapter.listProjects();
    expect(summary).toEqual({
      id: PROJECT,
      platform: 'chatgpt',
      name: 'Trip',
      description: 'Plans',
      createdAt: null,
      updatedAt: null,
      url: `${ORIGIN}/g/g-p-trip/project`,
      knowledgeCount: 1,
    });
    const project = await adapter.getProject(PROJECT);
    expect(project.knowledge).toEqual([
      {
        id: 'k1',
        name: 'a.pdf',
        mime: 'application/pdf',
        size: 0,
        origin: 'project-knowledge',
        source: { kind: 'url', url: `${ORIGIN}/files/k1.pdf` },
      },
      { id: 'k2', name: 'k2', origin: 'project-knowledge', source: null },
    ]);
    expect(project).toMatchObject({ knowledgeCount: 2, instructions: 'Short' });
    expect(project.conversations).toEqual([
      expect.objectContaining({ id: 'pc1', project: 'Trip', url: `${ORIGIN}/c/pc1` }),
    ]);
    expect(requests.find((r) => r.url.pathname.includes('/files/download/k1'))!.url.search).toBe(
      '?inline=false',
    );
  });

  it('throws ChatNotFoundError for a missing project and tells which project is open', async () => {
    const missing = serverWith(() => reply({}, 404));
    await expect(missing.adapter.getProject(PROJECT)).rejects.toBeInstanceOf(ChatNotFoundError);

    const gizmo = { id: PROJECT, display: { name: 'Trip' } };
    const onProjectPage = serverWith(() => ({ gizmo, files: [] }), {
      page: `${ORIGIN}/g/${PROJECT}/project`,
    });
    expect(await onProjectPage.adapter.getCurrentProject()).toEqual({ id: PROJECT, name: 'Trip' });

    const inChat = serverWith((url) =>
      url.pathname === `/backend-api/conversation/${CHAT}`
        ? conversation({ u: { parent: null } }, { gizmo_id: PROJECT })
        : { gizmo, files: [] },
    );
    expect(await inChat.adapter.getCurrentProject()).toEqual({ id: PROJECT, name: 'Trip' });

    const plain = serverWith(() => conversation({ u: { parent: null } }, { gizmo_id: 'g-other' }));
    expect(await plain.adapter.getCurrentProject()).toBeNull();
    const nothing = serverWith(() => ({}), { page: `${ORIGIN}/` });
    expect(await nothing.adapter.getCurrentProject()).toBeNull();
  });

  it('reads a conversation: links files, falls back to extracted text, names the project', async () => {
    const answer = conversation(
      {
        u1: {
          parent: null,
          role: 'user',
          metadata: {
            attachments: [
              { id: 'f1', name: 'a.png', mime_type: 'image/png' },
              { id: 'f2', name: 'b.pdf', mime_type: 'application/pdf' },
            ],
          },
        },
        t1: {
          parent: 'u1',
          role: 'tool',
          type: 'multimodal_text',
          parts: ['Use ref_id "turn1file0" ok', 'Body text'],
        },
        a1: { parent: 't1', parts: ['[r](sandbox:/mnt/r.txt)'] },
      },
      { current_node: 'a1', gizmo_id: PROJECT },
    );
    const { adapter, requests } = serverWith((url) => {
      const path = url.pathname;
      if (path === `/backend-api/conversation/${CHAT}`) return answer;
      if (path === `/backend-api/gizmos/${PROJECT}`) {
        return { gizmo: { id: PROJECT, display: { name: 'Trip' } }, files: [] };
      }
      if (path.endsWith('/f1'))
        return { status: 'success', download_url: 'https://cdn.example/f1' };
      if (path.endsWith('/f2')) return reply({}, 404);
      if (path.endsWith('/interpreter/download')) {
        return {
          status: 'success',
          download_url: `/sandbox${url.searchParams.get('sandbox_path')}`,
        };
      }
      return {};
    });
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const chat = await adapter.getConversation(CHAT);
    expect(chat.project).toBe('Trip');
    const [upload, reply2] = chat.messages;
    expect(upload!.attachments[0]).toMatchObject({
      source: { kind: 'url', url: 'https://cdn.example/f1' },
    });
    expect(upload!.attachments[1]).toMatchObject({
      source: { kind: 'text', text: 'Body text', mime: 'text/plain' },
      note: 'extracted-text-only',
    });
    expect(info).toHaveBeenCalledWith('[chatintact]', 'ChatGPT file link not given', 404);
    expect(reply2!.attachments[0]!.source).toEqual({
      kind: 'url',
      url: `${ORIGIN}/sandbox/mnt/r.txt`,
    });
    const download = requests.find((r) => r.url.pathname.endsWith('/f1'))!;
    expect(download.url.search).toBe(`?conversation_id=${CHAT}&inline=false`);

    expect(await adapter.fileLink(CHAT, 'a1:/mnt/r.txt')).toBe(`${ORIGIN}/sandbox/mnt/r.txt`);
    expect(await adapter.fileLink(CHAT, 'unknown')).toBeNull();
    expect(await adapter.fileLink('other-chat', 'u1:f1')).toBeNull();
  });

  it('gives no link for a bad status, and throws for 401, 429 or a format error', async () => {
    const { adapter } = serverWith((url) => {
      if (url.pathname === `/backend-api/conversation/${CHAT}`) {
        return conversation(
          { u1: { parent: null, role: 'user', metadata: { attachments: [{ id: 'f' }] } } },
          { current_node: 'u1' },
        );
      }
      return { status: 'pending', error_code: null };
    });
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const chat = await adapter.getConversation(CHAT);
    expect(chat.messages[0]!.attachments[0]).toMatchObject({ source: null, note: 'unavailable' });
    expect(info).toHaveBeenCalledWith('[chatintact]', 'ChatGPT file link not given', 'pending');

    const broken = serverWith(() => ({ conversation_id: CHAT }));
    await expect(broken.adapter.getConversation(CHAT)).rejects.toBeInstanceOf(PlatformFormatError);
    await expect(broken.adapter.getConversation(CHAT)).rejects.toMatchObject({
      path: 'conversation.mapping',
    });
  });

  it('keeps file refs for the last three chats only', async () => {
    const chats = ['c1', 'c2', 'c3', 'c4'];
    const { adapter } = serverWith((url) => {
      const id = url.pathname.split('/').at(-1)!;
      if (url.pathname.startsWith('/backend-api/conversation/') && chats.includes(id)) {
        return {
          ...conversation(
            { u: { parent: null, role: 'user', metadata: { attachments: [{ id: 'f' }] } } },
            { current_node: 'u' },
          ),
          conversation_id: id,
        };
      }
      return { status: 'success', download_url: 'https://cdn.example/x' };
    });
    for (const id of chats) await adapter.getConversation(id);
    expect(await adapter.fileLink('c1', 'u:f')).toBeNull();
    expect(await adapter.fileLink('c2', 'u:f')).toBe('https://cdn.example/x');
  });
});
