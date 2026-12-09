import { describe, expect, it } from 'vitest';
import type { Chat, Turn } from '../../src/core/model/chat';
import { closeFences, escapeLinkText, linkTarget, yaml } from '../../src/core/notes/md-text';
import {
  renderMarkdown,
  type RenderLabels,
  type RenderOptions,
} from '../../src/core/notes/markdown-note';
import { JSON_FORMAT, renderJson } from '../../src/core/notes/json-note';

const labels: RenderLabels = {
  user: 'Me',
  assistant: 'Bot',
  untitled: 'No title',
  thinking: 'Thought',
  noResults: 'nothing found',
  toolError: 'failed',
  attachments: 'Files',
  extractedOnly: 'text only',
  extractedPartial: 'part of text',
  rebuiltFromChat: 'rebuilt',
  recompressed: 'squeezed',
  preview: 'preview',
  otherBranches: 'Other paths',
  stopped: 'stopped early',
  incomplete: 'chat is partial',
  myNotes: 'Mine',
  keepNotes: 'unused',
  thinkingFor: (s) => `Thought for ${s}s`,
  webSearch: (q) => `Searched ${q}`,
  tools: (n) => `${n} tools`,
  attachmentFailed: (r) => `failed: ${r}`,
  unreadable: (k) => `cannot read ${k}`,
  branch: (n, fork) =>
    fork ? `Path ${n} after ${fork.branch}.${fork.position}` : `Path ${n} start`,
  selection: (c, t) => `${c} of ${t}`,
};

const options = (extra: Partial<RenderOptions> = {}): RenderOptions => ({
  labels,
  includeThinking: true,
  includeToolCalls: true,
  toolCallDetail: 'compact',
  includeBranches: true,
  exportedAt: new Date('2025-02-03T04:05:06Z'),
  createdSource: 'platform',
  timeZone: 'UTC',
  ...extra,
});

const turn = (id: string, role: Turn['role'], extra: Partial<Turn> = {}): Turn => ({
  id,
  role,
  createdAt: '2025-01-02T03:04:05Z',
  blocks: [{ type: 'text', markdown: `words of ${id}  \n` }],
  attachments: [],
  ...extra,
});

const chat = (extra: Partial<Chat> = {}): Chat => ({
  id: 'abc',
  platform: 'claude',
  title: 'Seed "trays"',
  createdAt: '2025-01-02T03:04:05Z',
  updatedAt: null,
  url: 'https://example.test/c/abc',
  messages: [turn('u1', 'user'), turn('a1', 'assistant')],
  branches: [],
  ...extra,
});

describe('small text helpers', () => {
  it('yaml', () => {
    expect([yaml(null), yaml(undefined), yaml(4.5), yaml(Infinity), yaml('a "b"')]).toEqual([
      'null',
      'null',
      '4.5',
      'Infinity',
      '"a \\"b\\""',
    ]);
  });

  it('escapes link text and encodes targets', () => {
    expect(escapeLinkText('a[b]\\c')).toBe('a\\[b\\]\\\\c');
    expect(linkTarget('dir (1)/a b.png')).toBe('dir%20%281%29/a%20b.png');
    expect(() => linkTarget('\ud800')).toThrow(URIError);
  });

  it('closes only fences that are left open', () => {
    expect(closeFences('a\n```js\ncode')).toBe('a\n```js\ncode\n```');
    expect(closeFences('```\nx\n```')).toBe('```\nx\n```');
    expect(closeFences('~~~~\nx\n~~~\n```\n')).toBe('~~~~\nx\n~~~\n```\n\n~~~~');
    expect(closeFences('```\r\nx')).toBe('```\r\nx');
    expect(closeFences('  ```\nx\n  ```  ')).toBe('  ```\nx\n  ```  ');
    expect(closeFences('```\n```js')).toBe('```\n```js\n```');
  });
});

describe('renderMarkdown', () => {
  it('writes the header, title and messages', () => {
    const note = renderMarkdown(chat({ model: 'm-1' }), options());
    expect(note).toBe(
      [
        '---',
        'title: "Seed \\"trays\\""',
        'platform: claude',
        'conversation_id: "abc"',
        'url: "https://example.test/c/abc"',
        'created: 2025-01-02T03:04:05+00:00',
        'updated: null',
        'created_source: platform',
        'exported: 2025-02-03T04:05:06+00:00',
        'model: "m-1"',
        'project: null',
        'message_count: 2',
        'attachments: 0',
        'tags: [ai-chat, claude]',
        '---',
        '',
        '# Seed "trays"',
        '',
        '## Me · 2025-01-02 03:04',
        '',
        'words of u1',
        '',
        '## Bot · 2025-01-02 03:04',
        '',
        'words of a1',
        '',
      ].join('\n'),
    );
  });

  it('uses the export time for `created` when asked, and notes a selection', () => {
    const note = renderMarkdown(
      chat({ title: '', selection: { total: 0 } }),
      options({ createdSource: 'export' }),
    );
    expect(note).toContain('created: 2025-02-03T04:05:06+00:00\n');
    expect(note).toContain('title: "No title"');
    expect(note).toContain('chosen_from: 0\n');
    expect(note).toContain('\n\n*2 of 0*\n\n');
  });

  it('flags partial chats and stopped messages', () => {
    const note = renderMarkdown(
      chat({
        incomplete: true,
        messages: [turn('a', 'assistant', { incomplete: true, createdAt: null })],
      }),
      options(),
    );
    expect(note).toContain('\n\n> ⚠️ chat is partial\n\n## Bot\n\nwords of a\n\n*stopped early*\n');
  });

  it('folds thinking, searches and unreadable parts into callouts', () => {
    const blocks: Turn['blocks'] = [
      { type: 'thinking', markdown: 'hmm\n\nok', seconds: 5 },
      { type: 'thinking', markdown: '', seconds: 0 },
      {
        type: 'web-search',
        query: 'ants',
        results: [{ title: 'A [x]', url: 'https://a.test/(1)' }],
      },
      { type: 'web-search', query: 'none', results: [] },
      { type: 'unreadable', kind: 'chart' },
    ];
    const text = renderMarkdown(
      chat({ messages: [turn('a', 'assistant', { blocks })] }),
      options(),
    );
    expect(text).toContain(
      [
        '> [!note]- Thought for 5s',
        '> hmm',
        '>',
        '> ok',
        '',
        '> [!note]- Thought',
        '>',
        '',
        '> [!info]- Searched ants',
        '> - [A \\[x\\]](https://a.test/(1))',
        '',
        '> [!info]- Searched none',
        '> nothing found',
        '',
        '> ⚠️ cannot read chart',
      ].join('\n'),
    );
    const hidden = renderMarkdown(
      chat({ messages: [turn('a', 'assistant', { blocks })] }),
      options({ includeThinking: false, includeToolCalls: false }),
    );
    expect(hidden).not.toContain('[!note]');
    expect(hidden).not.toContain('[!info]');
    expect(hidden).toContain('cannot read chart');
  });

  const calls: Turn['blocks'] = [
    {
      type: 'tool-call',
      name: 'run',
      label: 'ls',
      isError: true,
      input: 'a ``` b',
      output: 'files',
    },
    { type: 'text', markdown: 'between' },
    { type: 'tool-call', name: 'read', inputLanguage: 'bash', input: 'cat x' },
  ];

  it('gathers every tool call in one callout at the first call', () => {
    const text = renderMarkdown(
      chat({ messages: [turn('a', 'assistant', { blocks: calls })] }),
      options(),
    );
    expect(text).toContain(
      '> [!abstract]- 2 tools\n> - **run**: ls (failed)\n> - **read**\n\nbetween',
    );
  });

  it('can show tool input and output in full', () => {
    const text = renderMarkdown(
      chat({ messages: [turn('a', 'assistant', { blocks: calls })] }),
      options({ toolCallDetail: 'full' }),
    );
    expect(text).toContain(
      [
        '> [!abstract]- 2 tools',
        '> **run**: ls (failed)',
        '>',
        '> ````json',
        '> a ``` b',
        '> ````',
        '>',
        '> ```',
        '> files',
        '> ```',
        '>',
        '> **read**',
        '>',
        '> ```bash',
        '> cat x',
        '> ```',
      ].join('\n'),
    );
  });

  it('lists attachments as links, wiki links or warnings', () => {
    const file = (id: string, name: string, note?: Turn['attachments'][number]['note']) => ({
      id,
      name,
      origin: 'user-upload' as const,
      source: null,
      ...(note ? { note } : {}),
    });
    const attachments = [
      file('1', 'cat.png', 'recompressed'),
      file('2', 'notes (v2).txt', 'preview'),
      file('3', 'lost.pdf'),
      file('4', 'plain.txt', 'extracted-text-only'),
    ];
    const c = chat({ messages: [turn('u', 'user', { attachments })] });
    const paths = new Map([
      ['1', 'files/cat.png'],
      ['2', 'files/notes (v2).txt'],
    ]);
    const base = { attachmentPaths: paths, attachmentErrors: new Map([['3', 'HTTP_404']]) };

    const plain = renderMarkdown(c, options(base));
    expect(plain).toContain(
      [
        '**Files:**',
        '- [cat.png](files/cat.png) (squeezed)',
        '- [notes (v2).txt](files/notes%20%28v2%29.txt) (preview)',
        '- ⚠️ lost.pdf — failed: HTTP_404',
        '- plain.txt (text only)',
      ].join('\n'),
    );
    expect(plain).toContain('attachments: 4\n');

    const flat = renderMarkdown(
      c,
      options({ ...base, obsidian: { wiki: false, keepLine: 'KEEP' } }),
    );
    expect(flat).toContain('- ![cat.png](files/cat.png) (squeezed)');
    expect(flat.endsWith('## Mine\n\nKEEP\n')).toBe(true);

    const wiki = renderMarkdown(
      c,
      options({ ...base, obsidian: { wiki: true, keepLine: 'KEEP' } }),
    );
    expect(wiki).toContain('- ![[files/cat.png]] (squeezed)');
    expect(wiki).toContain('- [[files/notes (v2).txt|notes (v2).txt]] (preview)');
  });

  it('lays out other branches, which may fork from earlier branches', () => {
    const c = chat({
      branches: [
        { forkAfterMessageId: 'u1', messages: [turn('b1', 'assistant'), turn('b2', 'user')] },
        { forkAfterMessageId: 'b2', messages: [turn('c1', 'assistant')] },
        { forkAfterMessageId: null, messages: [turn('d1', 'user')] },
        { forkAfterMessageId: 'nope', messages: [] },
      ],
    });
    const text = renderMarkdown(c, options());
    const headings = text.split('\n').filter((line) => /^#{3} /.test(line));
    expect(headings).toEqual([
      '### Path 2 after 1.1',
      '### Path 3 after 2.3',
      '### Path 4 start',
      '### Path 5 start',
    ]);
    expect(text).toContain('## Other paths');
    expect(text).toContain('#### Bot · 2025-01-02 03:04');
    expect(renderMarkdown(c, options({ includeBranches: false }))).not.toContain('Other paths');
  });

  it('throws on a date it cannot read', () => {
    expect(() => renderMarkdown(chat({ createdAt: 'never' }), options())).toThrow(
      'Invalid date: never',
    );
  });
});

describe('renderJson', () => {
  const file = {
    id: 'f',
    name: 'a.txt',
    origin: 'artifact' as const,
    source: null,
    size: 0,
    mime: '',
    note: 'preview' as const,
  };
  const c = chat({
    archived: true,
    project: 'Garden',
    selection: { total: 9 },
    messages: [
      turn('a', 'assistant', {
        incomplete: true,
        attachments: [file],
        blocks: [
          { type: 'text', markdown: 'hi' },
          { type: 'thinking', markdown: 'x' },
          { type: 'tool-call', name: 'n' },
          { type: 'web-search', query: 'q', results: [] },
          { type: 'unreadable', kind: 'k' },
        ],
      }),
    ],
    branches: [{ forkAfterMessageId: null, messages: [turn('z', 'user')] }],
  });
  const base = {
    includeThinking: false,
    includeToolCalls: false,
    includeBranches: false,
    exportedAt: new Date(0),
  };

  it('names the format and trims what was not asked for', () => {
    const out = JSON.parse(renderJson(c, base)) as {
      format: string;
      exportedAt: string;
      conversation: Record<string, unknown>;
    };
    expect(out.format).toBe(JSON_FORMAT);
    expect(out.exportedAt).toBe('1970-01-01T00:00:00.000Z');
    expect(Object.keys(out.conversation)).toEqual([
      'id',
      'platform',
      'title',
      'url',
      'createdAt',
      'updatedAt',
      'project',
      'archived',
      'chosenFrom',
      'messages',
      'branches',
    ]);
    const [message] = out.conversation.messages as {
      blocks: { type: string }[];
      attachments: unknown[];
    }[];
    expect(message?.blocks.map((b) => b.type)).toEqual(['text', 'unreadable']);
    expect(message?.attachments).toEqual([
      { name: 'a.txt', size: 0, origin: 'artifact', note: 'preview' },
    ]);
    expect(out.conversation.branches).toEqual([]);
  });

  it('adds paths, errors, branches and optional blocks', () => {
    const text = renderJson(c, {
      ...base,
      includeThinking: true,
      includeToolCalls: true,
      includeBranches: true,
      attachmentPaths: new Map([['f', 'files/a.txt']]),
      attachmentErrors: new Map([['f', 'HTTP_500']]),
    });
    expect(text.endsWith('}\n')).toBe(true);
    const out = JSON.parse(text) as {
      conversation: {
        messages: { blocks: unknown[]; attachments: Record<string, unknown>[] }[];
        branches: { forkAfterMessageId: null }[];
      };
    };
    expect(out.conversation.messages[0]?.blocks).toHaveLength(5);
    expect(out.conversation.messages[0]?.attachments[0]).toMatchObject({
      path: 'files/a.txt',
      error: 'HTTP_500',
    });
    expect(out.conversation.branches[0]?.forkAfterMessageId).toBeNull();
  });

  it('rejects an invalid export date', () => {
    expect(() => renderJson(c, { ...base, exportedAt: new Date(NaN) })).toThrow(RangeError);
  });
});
