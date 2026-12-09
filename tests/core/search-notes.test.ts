// @vitest-environment happy-dom
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { fileText } from '../../src/core/search/attachments';
import {
  attachmentOwner,
  extensionOf,
  isWanted,
  mayBeNote,
  noteFormatOf,
} from '../../src/core/search/kinds';
import {
  parseDocxNote,
  parseHtmlNote,
  parseJsonNote,
  parseMarkdownNote,
  parseNote,
} from '../../src/core/search/parsers';
import { headingRole, plainText } from '../../src/core/search/prose';

describe('search path classification', () => {
  it('detects supported note formats from file names', () => {
    expect(noteFormatOf('thread.md')).toBe('markdown');
    expect(noteFormatOf('md')).toBe('markdown');
    expect(noteFormatOf('export.JSON')).toBe('json');
    expect(noteFormatOf('chat.html')).toBe('html');
    expect(noteFormatOf('notes.docx')).toBe('docx');
    expect(noteFormatOf('readme.txt')).toBeNull();
    expect(noteFormatOf('noext')).toBeNull();
  });

  it('filters hidden and reserved folders in mayBeNote', () => {
    expect(mayBeNote('Chats/Claude/Budget.md')).toBe(true);
    expect(mayBeNote('.obsidian/Budget.md')).toBe(false);
    expect(mayBeNote('Chats/.hidden.md')).toBe(false);
    expect(mayBeNote('Chats/files/extra.md')).toBe(false);
    expect(mayBeNote('Chats/knowledge/doc.json')).toBe(false);
    expect(mayBeNote('Chats/sources/ref.html')).toBe(false);
    expect(mayBeNote('_reports/summary.md')).toBe(false);
    expect(mayBeNote('Chats/files.md')).toBe(true);
  });

  it('extracts extensions and attachment owners accurately', () => {
    expect(extensionOf('.gitignore')).toBe('');
    expect(extensionOf('Makefile')).toBe('');
    expect(extensionOf('src/app.TSX')).toBe('tsx');

    expect(attachmentOwner('Chats/Topic/files/spec.txt')).toBe('Chats/Topic/');
    expect(attachmentOwner('Chats/Topic/knowledge/sheet.xlsx')).toBe('Chats/Topic/');
    expect(attachmentOwner('files/snippet.py')).toBe('');
    expect(attachmentOwner('Chats/Topic/files/photo.png')).toBeNull();
    expect(attachmentOwner('Chats/Topic/other/spec.txt')).toBeNull();
    expect(attachmentOwner('plain.txt')).toBeNull();

    expect(isWanted('Chats/a.md')).toBe(true);
    expect(isWanted('Chats/files/a.txt')).toBe(true);
    expect(isWanted('Chats/files/a.png')).toBe(false);
  });
});

describe('headingRole and plainText', () => {
  it('recognizes user and platform assistant headings with optional time', () => {
    expect(headingRole('User · 2026-03-10 09:15')).toEqual({
      role: 'user',
      time: '2026-03-10 09:15',
    });
    expect(headingRole('Пользователь · 2026-03-10 09:16 · extra')).toEqual({
      role: 'user',
      time: '2026-03-10 09:16',
    });
    expect(headingRole('Claude')).toEqual({ role: 'assistant', time: null });
    expect(headingRole('Gemini ·   ')).toEqual({ role: 'assistant', time: null });
    expect(headingRole('Unknown · 2026-03-10')).toBeNull();
  });

  it('strips callouts, quotes, code fences, links, inline formatting and headings', () => {
    const md = [
      '> [!info]- Note',
      '> Quoted **bold** and `code`',
      '```ts',
      'const x = 1;',
      '```',
      'See ![diagram](img.png) and [docs](https://example.test).',
      '### Section',
      '',
      '',
      '',
      'Tail   spacing',
    ].join('\n');

    expect(plainText(md)).toBe(
      'Note\nQuoted bold and code\nconst x = 1;\nSee diagram and docs.\nSection\n\nTail spacing',
    );
  });
});

describe('note parsers', () => {
  it('parses Markdown notes, preserving empty string properties and respecting fences', () => {
    const noteText = [
      '---',
      'title: "Release Checklist"',
      'platform: claude',
      'project: null',
      'created: ',
      'updated: ',
      'tags: [ai-chat, ops]',
      '---',
      '',
      '## User · 2026-04-01 08:00',
      '```md',
      '## Claude',
      'Still inside fence',
      '```',
      '',
      '## Claude · 2026-04-01 08:01',
      'Ready to deploy.',
      '',
      '## Other branches',
      'Ignored branch text.',
    ].join('\n');

    const parsed = parseMarkdownNote(noteText);
    expect(parsed).toEqual({
      title: 'Release Checklist',
      platform: 'claude',
      url: null,
      project: null,
      created: '',
      updated: '',
      messages: [
        { role: 'user', time: '2026-04-01 08:00', text: 'Claude\nStill inside fence' },
        { role: 'assistant', time: '2026-04-01 08:01', text: 'Ready to deploy.' },
      ],
    });
  });

  it('breaks an unclosed fence on a stamped speaker heading or section title', () => {
    const noteText = [
      '---',
      'title: Broken Fence',
      'platform: gemini',
      'tags: ai-chat',
      '---',
      '## User · 2026-05-02 10:00',
      '```',
      'unclosed code',
      '## Gemini · 2026-05-02 10:01',
      'Recovered response',
    ].join('\n');

    const parsed = parseMarkdownNote(noteText);
    expect(parsed?.messages).toHaveLength(2);
    expect(parsed?.messages[1]?.text).toBe('Recovered response');
  });

  it('rejects Markdown notes without ai-chat word boundary or with CRLF', () => {
    expect(parseMarkdownNote('---\r\nplatform: claude\r\ntags: ai-chat\r\n---\r\n')).toBeNull();
    expect(parseMarkdownNote('---\nplatform: claude\ntags: ai-chats\n---\n')).toBeNull();
  });

  it('parses JSON notes and throws TypeError on null JSON document', () => {
    const json = JSON.stringify({
      format: 'chatintact/conversation@1',
      conversation: {
        platform: 'chatgpt',
        title: 'API Design',
        url: 'https://example.test/c/1',
        project: 'Core',
        createdAt: '2026-02-11T12:00:00Z',
        updatedAt: '2026-02-11T12:05:00Z',
        messages: [
          { role: 'user', createdAt: '12:00', blocks: [{ markdown: 'Hello **team**' }] },
          {
            role: 'assistant',
            blocks: [{ query: 'search query' }, { name: 'calc', output: '42' }],
          },
        ],
      },
    });

    expect(parseJsonNote(json)).toEqual({
      title: 'API Design',
      platform: 'chatgpt',
      url: 'https://example.test/c/1',
      project: 'Core',
      created: '2026-02-11T12:00:00Z',
      updated: '2026-02-11T12:05:00Z',
      messages: [
        { role: 'user', time: '12:00', text: 'Hello team' },
        { role: 'assistant', time: null, text: 'search query\n\ncalc\n42' },
      ],
    });

    expect(() => parseJsonNote('null')).toThrow(TypeError);
    expect(parseJsonNote('{bad json')).toBeNull();
  });

  it('parses HTML notes with properties table and main container', () => {
    const html = `<!doctype html><html><body><main>
      <table class="properties">
        <tr><td>title</td><td>Roadmap</td></tr>
        <tr><td>platform</td><td>deepseek</td></tr>
        <tr><td>created</td><td>2026-06-01</td></tr>
      </table>
      <h2>User · 09:00</h2>
      <p>First paragraph</p>
      <p>Second paragraph</p>
      <h4>DeepSeek</h4>
      <p>Answer text</p>
      <h2>Другие ветки</h2>
      <p>Ignored</p>
    </main></body></html>`;

    expect(parseHtmlNote(html)).toEqual({
      title: 'Roadmap',
      platform: 'deepseek',
      url: null,
      project: null,
      created: '2026-06-01',
      updated: null,
      messages: [
        { role: 'user', time: '09:00', text: 'First paragraph\n\nSecond paragraph' },
        { role: 'assistant', time: null, text: 'Answer text' },
      ],
    });
  });

  it('parses Word (.docx) notes and Office/text attachments', () => {
    const docXml =
      '<w:document><w:body>' +
      '<w:tbl>' +
      '<w:tr><w:tc><w:p><w:r><w:t>title</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>A &amp; B</w:t></w:r></w:p></w:tc></w:tr>' +
      '<w:tr><w:tc><w:p><w:r><w:t>platform</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>grok</w:t></w:r></w:p></w:tc></w:tr>' +
      '</w:tbl>' +
      '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>User · 11:00</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>Line 1</w:t><w:br/><w:t>Line 2</w:t><w:tab/><w:t>&lt;ok&gt;</w:t></w:r></w:p>' +
      '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Other branches</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>Skip me</w:t></w:r></w:p>' +
      '</w:body></w:document>';

    const docxBytes = zipSync({ 'word/document.xml': strToU8(docXml) });
    const parsed = parseNote('chat.docx', docxBytes);
    expect(parsed).toEqual({
      title: 'A & B',
      platform: 'grok',
      url: null,
      project: null,
      created: null,
      updated: null,
      messages: [{ role: 'user', time: '11:00', text: 'Line 1\nLine 2\t<ok>' }],
    });
    expect(parseDocxNote(strToU8('not a zip'))).toBeNull();

    // Attachments: plain text, binary rejection, and pptx numeric slide ordering
    expect(fileText('notes.txt', strToU8('hello world'))).toBe('hello world');
    expect(fileText('notes.txt', new Uint8Array([65, 0, 66]))).toBeNull();
    expect(fileText('empty.txt', strToU8('   \n\t '))).toBeNull();

    const pptxBytes = zipSync({
      'ppt/slides/slide10.xml': strToU8('<p:sld><a:t>Ten</a:t></p:sld>'),
      'ppt/slides/slide2.xml': strToU8('<p:sld><a:t>Two</a:t></p:sld>'),
    });
    expect(fileText('deck.pptx', pptxBytes)).toBe('Two\n\nTen');
  });
});
