// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  htmlSection,
  htmlText,
  markdownSection,
  withSection,
  writeSections,
} from '../../src/core/takeout/appendage';
import { SECTION_END, SECTION_START } from '../../src/core/takeout/markers';
import { filesAdded, reportMarkdown, writeReport } from '../../src/core/takeout/summary-doc';
import type { ChatCompletion, ReportLabels, SectionLabels } from '../../src/core/takeout/types';

const SECTION_LABELS: SectionLabels = {
  heading: 'From Google Takeout',
  intro: (date) => `Imported on ${date}.`,
  files: 'Files',
  user: 'You',
  assistant: 'Gemini',
  attachments: 'Attachments',
  notInTakeout: 'not in Takeout',
};

const REPORT_LABELS: ReportLabels = {
  title: 'Takeout import',
  summary: (date, chats, files, prompts) =>
    `${date}: ${chats} chats, ${files} files, ${prompts} prompts`,
  chat: (files, prompts) => `${files} files, ${prompts} prompts`,
  filesOnly: 'files only',
};

interface WritableDirStub {
  handle: FileSystemDirectoryHandle;
  store: Map<string, string>;
  subdirs: Map<string, WritableDirStub>;
}

function makeWritableDir(initial: Record<string, string> = {}): WritableDirStub {
  const store = new Map<string, string>(Object.entries(initial));
  const subdirs = new Map<string, WritableDirStub>();

  const handle = {
    kind: 'directory' as const,
    name: 'root',
    getDirectoryHandle(
      name: string,
      opts?: { create?: boolean },
    ): Promise<FileSystemDirectoryHandle> {
      let sub = subdirs.get(name);
      if (!sub) {
        if (!opts?.create) return Promise.reject(new Error(`Missing dir ${name}`));
        sub = makeWritableDir();
        subdirs.set(name, sub);
      }
      return Promise.resolve(sub.handle);
    },
    getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileSystemFileHandle> {
      if (!store.has(name) && !opts?.create) {
        return Promise.reject(new Error(`Missing file ${name}`));
      }
      const fh = {
        kind: 'file' as const,
        name,
        getFile: () => Promise.resolve(new File([store.get(name) ?? ''], name)),
        createWritable() {
          let buf = '';
          return Promise.resolve({
            write(data: string | Uint8Array) {
              buf = typeof data === 'string' ? data : new TextDecoder().decode(data);
              return Promise.resolve();
            },
            close() {
              store.set(name, buf);
              return Promise.resolve();
            },
          });
        },
      } as unknown as FileSystemFileHandle;
      return Promise.resolve(fh);
    },
  } as unknown as FileSystemDirectoryHandle;

  return { handle, store, subdirs };
}

describe('htmlText', () => {
  it('converts HTML blocks, lists, line breaks, and strips scripts/styles/comments', () => {
    const html =
      '<!-- ignore --><style>.x{}</style><script>alert(1)</script>' +
      '<p>Hello <b>world</b><br>line two  </p>' +
      '<ul><li><p>first</p></li><li><p>second</p></li></ul>' +
      '<div>tail</div>';
    expect(htmlText(html)).toBe('Hello world\nline two\n\n- first\n- second\n\ntail');
  });

  it('collapses adjacent list-item gaps left-to-right without overlapping', () => {
    const html = '<ul><li><p>one</p></li><li><p>two</p></li><li><p>three</p></li></ul>';
    expect(htmlText(html)).toBe('- one\n- two\n\n- three');
  });
});

describe('markdownSection, htmlSection, withSection, and writeSections', () => {
  const sampleCompletion = (dir: FileSystemDirectoryHandle): ChatCompletion => ({
    chat: {
      id: '0123456789abcdef',
      title: 'Rocket [Plan]',
      path: 'space/',
      dir,
      notes: [
        { name: 'note.md', format: 'markdown' },
        { name: 'note.html', format: 'html' },
        { name: 'note.json', format: 'json' },
      ],
      userMinutes: new Set(),
      offset: 120,
      files: [],
    },
    files: [
      {
        time: '2026-08-01T10:00:00Z',
        takeoutName: 'chart-0123456789abcdef.png',
        path: 'files/chart (1).png',
      },
    ],
    prompts: [
      {
        chatId: '0123456789abcdef',
        time: '2026-08-01T11:05:00Z',
        text: 'Check <this>\n\nSecond para',
        answer: '<p>Looks good</p>',
        files: ['a.png', 'b.pdf'],
        links: [
          { takeoutName: 'a.png', path: 'files/a.png' },
          { takeoutName: 'b.pdf', path: null },
        ],
      },
    ],
  });

  it('renders Markdown and HTML sections accurately', () => {
    const dir = makeWritableDir().handle;
    const comp = sampleCompletion(dir);

    const md = markdownSection(comp, SECTION_LABELS, '2026-09-01');
    expect(md).toBe(
      [
        SECTION_START,
        '## From Google Takeout',
        'Imported on 2026-09-01.',
        '### Files',
        '- 2026-08-01 12:00 \u00b7 [chart (1).png](files/chart%20%281%29.png)',
        [
          '### You \u00b7 2026-08-01 13:05',
          'Check <this>\n\nSecond para',
          '**Attachments:**\n- [a.png](files/a.png)\n- b.pdf (not in Takeout)',
        ].join('\n\n'),
        '### Gemini \u00b7 2026-08-01 13:05\n\nLooks good',
        SECTION_END,
      ].join('\n\n'),
    );

    const html = htmlSection(comp, SECTION_LABELS, '2026-09-01');
    expect(html).toBe(
      [
        SECTION_START,
        '<section class="takeout">',
        '<h2>From Google Takeout</h2>',
        '<p>Imported on 2026-09-01.</p>',
        '<h3>Files</h3><ul><li>2026-08-01 12:00 \u00b7 <a href="files/chart%20%281%29.png">chart (1).png</a></li></ul>',
        '<h3>You \u00b7 2026-08-01 13:05</h3>',
        '<p>Check &lt;this&gt;</p><p>Second para</p>',
        '<p><strong>Attachments:</strong></p><ul><li><a href="files/a.png">a.png</a></li><li>b.pdf (not in Takeout)</li></ul>',
        '<h3>Gemini \u00b7 2026-08-01 13:05</h3><p>Looks good</p>',
        '</section>',
        SECTION_END,
      ].join('\n'),
    );
  });

  it('replaces existing sections and inserts before last </body> in HTML', () => {
    const md = withSection(`hello\n\n${SECTION_START}\nold\n${SECTION_END}\n`, 'NEW', 'markdown');
    expect(md).toBe('hello\n\nNEW\n');

    const html = withSection('<html><body><p>hi</p></body></html>', 'SEC', 'html');
    expect(html).toBe('<html><body><p>hi</p>SEC\n</body></html>');

    const htmlNoBody = withSection('<p>hi</p>', 'SEC', 'html');
    expect(htmlNoBody).toBe('<p>hi</p>SEC\n');
  });

  it('writes only markdown and html notes, leaving json untouched', async () => {
    const dir = makeWritableDir({
      'note.md': '# Title\n',
      'note.html': '<body><p>Body</p></body>',
      'note.json': '{"keep":true}',
    });
    const comp = sampleCompletion(dir.handle);

    await writeSections(comp, SECTION_LABELS, '2026-09-01');
    expect(dir.store.get('note.md')).toContain(SECTION_START);
    expect(dir.store.get('note.html')).toContain('<section class="takeout">');
    expect(dir.store.get('note.json')).toBe('{"keep":true}');
  });
});

describe('filesAdded, reportMarkdown, and writeReport', () => {
  it('counts distinct prompt links plus direct files and formats the report', async () => {
    const root = makeWritableDir();
    const c1: ChatCompletion = {
      chat: {
        id: '0123456789abcdef',
        title: 'Chat [1]',
        path: 'a/',
        dir: root.handle,
        notes: [
          { name: 'view.html', format: 'html' },
          { name: 'chat (1).md', format: 'markdown' },
        ],
        userMinutes: new Set(),
        files: [],
      },
      files: [{ time: '2026-01-01T00:00:00Z', takeoutName: 'x', path: 'files/x.png' }],
      prompts: [
        {
          chatId: '0123456789abcdef',
          time: '2026-01-01T00:00:00Z',
          text: 'p1',
          answer: '',
          files: ['a', 'b', 'c'],
          links: [
            { takeoutName: 'a', path: 'files/a.png' },
            { takeoutName: 'b', path: 'files/a.png' },
            { takeoutName: 'c', path: null },
          ],
        },
      ],
    };
    const c2: ChatCompletion = {
      chat: {
        id: 'fedcba9876543210',
        title: '',
        path: '',
        dir: root.handle,
        notes: [{ name: 'only.json', format: 'json' }],
        userMinutes: new Set(),
        files: [],
      },
      files: [{ time: '2026-01-01T00:00:00Z', takeoutName: 'y', path: 'files/y.pdf' }],
      prompts: [],
    };

    expect(filesAdded(c1)).toBe(2);
    expect(filesAdded(c2)).toBe(1);

    const report = reportMarkdown([c1, c2], REPORT_LABELS, '2026-09-01');
    expect(report).toBe(
      [
        '# Takeout import',
        '',
        '2026-09-01: 2 chats, 3 files, 1 prompts',
        '',
        '- [Chat \\[1\\]](../a/chat%20%281%29.md): 2 files, 1 prompts',
        '- [fedcba9876543210](../only.json): 1 files, 0 prompts (files only)',
        '',
      ].join('\n'),
    );

    const fileName = await writeReport(root.handle, report, '2026-09-01-12-30');
    expect(fileName).toBe('takeout-2026-09-01-12-30.md');
    expect(root.subdirs.get('_reports')?.store.get(fileName)).toBe(report);
  });
});
