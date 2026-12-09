import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { completeFromTakeout, planCompletion } from '../../src/core/takeout/merger';
import type { CompletionProgress, SavedChat, TakeoutPrompt } from '../../src/core/takeout/types';
import { readArchive } from '../../src/core/takeout/vault-scan';

const CHAT_MD = '0123456789abcdef';
const CHAT_JSON = 'fedcba9876543210';

class MemDir {
  readonly kind = 'directory' as const;
  readonly files = new Map<string, Uint8Array>();
  readonly dirs = new Map<string, MemDir>();

  constructor(readonly name: string) {}

  addFile(name: string, content: string | Uint8Array): this {
    this.files.set(name, typeof content === 'string' ? strToU8(content) : content);
    return this;
  }

  addDir(dir: MemDir): this {
    this.dirs.set(dir.name, dir);
    return this;
  }

  async *values(): AsyncIterableIterator<FileSystemFileHandle | FileSystemDirectoryHandle> {
    await Promise.resolve();
    for (const [name] of this.files) {
      yield this.fileHandle(name);
    }
    for (const [, dir] of this.dirs) {
      yield dir as unknown as FileSystemDirectoryHandle;
    }
  }

  getDirectoryHandle(
    name: string,
    opts?: { create?: boolean },
  ): Promise<FileSystemDirectoryHandle> {
    let sub = this.dirs.get(name);
    if (!sub) {
      if (!opts?.create)
        return Promise.reject(new DOMException(`Missing dir: ${name}`, 'NotFoundError'));
      sub = new MemDir(name);
      this.dirs.set(name, sub);
    }
    return Promise.resolve(sub as unknown as FileSystemDirectoryHandle);
  }

  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileSystemFileHandle> {
    if (!this.files.has(name)) {
      if (!opts?.create)
        return Promise.reject(new DOMException(`Missing file: ${name}`, 'NotFoundError'));
      this.files.set(name, new Uint8Array(0));
    }
    return Promise.resolve(this.fileHandle(name));
  }

  private fileHandle(name: string): FileSystemFileHandle {
    const fileStore = this.files;
    return {
      kind: 'file',
      name,
      getFile: () => Promise.resolve(new File([new Uint8Array(fileStore.get(name) ?? [])], name)),
      createWritable: () => {
        let chunks: Uint8Array[] = [];
        return Promise.resolve({
          write(data: string | Uint8Array) {
            chunks.push(typeof data === 'string' ? strToU8(data) : new Uint8Array(data));
            return Promise.resolve();
          },
          close() {
            const total = chunks.reduce((n, c) => n + c.byteLength, 0);
            const out = new Uint8Array(total);
            let off = 0;
            for (const c of chunks) {
              out.set(c, off);
              off += c.byteLength;
            }
            fileStore.set(name, out);
            chunks = [];
            return Promise.resolve();
          },
        });
      },
    } as unknown as FileSystemFileHandle;
  }
}

function makePng(width: number, height: number, extraByte = 0): Uint8Array {
  const bytes = new Uint8Array(25);
  bytes.set([0x89, 0x50, 0x4e, 0x47], 0);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const dv = new DataView(bytes.buffer);
  dv.setUint32(16, width, false);
  dv.setUint32(20, height, false);
  bytes[24] = extraByte;
  return bytes;
}

describe('planCompletion', () => {
  it('detects missing prompts outside +/-1 minute window and candidate files by stem', () => {
    const dir = new MemDir('chat') as unknown as FileSystemDirectoryHandle;
    const chat: SavedChat = {
      id: CHAT_MD,
      title: 'Test',
      path: 'chat/',
      dir,
      notes: [{ name: 'note.md', format: 'markdown' }],
      userMinutes: new Set(['2026-08-01 12:00']),
      offset: 120,
      files: ['files/already.png'],
    };

    const prompts: TakeoutPrompt[] = [
      // Within +1m of 10:00Z (= 12:00+02:00): NOT missing
      {
        chatId: CHAT_MD,
        time: '2026-08-01T10:01:00Z',
        text: 'matched',
        answer: '<p>ok</p>',
        files: ['already-0123456789abcdef.jpg', 'fresh-0123456789abcdef.pdf'],
      },
      // Outside +/-1m: missing
      {
        chatId: CHAT_MD,
        time: '2026-08-01T10:05:00Z',
        text: 'missed',
        answer: '<p>ans</p>',
        files: ['extra-0123456789abcdef.png'],
      },
    ];

    const plans = planCompletion([chat], prompts);
    expect(plans).toHaveLength(1);
    expect(plans[0]!.missing.map((p) => p.text)).toEqual(['missed']);
    expect(plans[0]!.candidates.map((c) => c.takeoutName)).toEqual([
      'fresh-0123456789abcdef.pdf',
      'extra-0123456789abcdef.png',
    ]);
  });
});

describe('readArchive and completeFromTakeout', () => {
  it('scans markdown and json-only chats, deduplicates by bytes and rotated image size, and copies missing files', async () => {
    const mdNote = [
      '---',
      'title: Space Notes',
      'platform: gemini',
      `url: https://gemini.google.com/app/${CHAT_MD}`,
      'created: 2026-08-01T12:00:00+02:00',
      'tags: [ai-chat]',
      '---',
      '',
      '## User \u00b7 2026-08-01 12:00',
      '',
      'See [pic](files/orig.png)',
      '',
      '## Gemini \u00b7 2026-08-01 12:00',
      '',
      'Got it.',
      '',
    ].join('\n');

    const jsonNote = JSON.stringify({
      format: 'chatintact/conversation@1',
      conversation: {
        platform: 'gemini',
        title: 'Json Chat',
        url: `https://gemini.google.com/app/${CHAT_JSON}`,
        createdAt: '2026-08-02T10:00:00Z',
        messages: [{ role: 'user', createdAt: '2026-08-02T10:00:00Z', text: 'First' }],
      },
    });

    const mdDir = new MemDir('space')
      .addFile('note.md', mdNote)
      .addDir(
        new MemDir('files')
          .addFile('orig.png', makePng(400, 300, 1))
          .addFile('report.pdf', 'OLD-CONTENT'),
      );
    const jsonDir = new MemDir('json-chat').addFile('chat.json', jsonNote);
    const root = new MemDir('archive')
      .addDir(mdDir)
      .addDir(jsonDir)
      .addDir(new MemDir('_reports').addFile('skip.md', mdNote));

    const scanned = await readArchive(root as unknown as FileSystemDirectoryHandle);
    expect(scanned.map((c) => [c.id, c.path, c.offset])).toEqual([
      [CHAT_MD, 'space/', 120],
      [CHAT_JSON, 'json-chat/', 0],
    ]);

    const activity = [
      {
        title: 'Prompted matched prompt with rotated image and colliding pdf',
        time: '2026-08-01T10:00:15Z',
        details: [{ url: `https://gemini.google.com/app/${CHAT_MD}` }],
        safeHtmlItem: [{ html: '<p>ok</p>' }],
        attachedFiles: [
          'rotated-0123456789abcdef.png', // 300x400 matches orig.png 400x300 -> skipped!
          'report-0123456789abcdef.pdf', // collides with report.pdf -> report (2).pdf
        ],
      },
      {
        title: 'Prompted edited prompt',
        time: '2026-08-01T10:30:00Z',
        details: [{ url: `https://gemini.google.com/app/${CHAT_MD}` }],
        safeHtmlItem: [{ html: '<p>Regenerated answer</p>' }],
        attachedFiles: ['absent-0123456789abcdef.txt'],
      },
      {
        title: 'Prompted json missing prompt with file',
        time: '2026-08-02T11:00:00Z',
        details: [{ url: `https://gemini.google.com/app/${CHAT_JSON}` }],
        safeHtmlItem: [{ html: '<p>Hidden</p>' }],
        attachedFiles: ['slide-0123456789abcdef.pdf'],
      },
    ];

    const zipBytes = zipSync({
      'Takeout/Gemini Apps/MyActivity.json': strToU8(JSON.stringify(activity)),
      'Takeout/Gemini Apps/rotated-0123456789abcdef.png': makePng(300, 400, 2),
      'Takeout/Gemini Apps/report-0123456789abcdef.pdf': strToU8('NEW-PDF'),
      'Takeout/Gemini Apps/slide-0123456789abcdef.pdf': strToU8('SLIDE'),
    });
    const source = { kind: 'files' as const, files: [new File([zipBytes], 'takeout.zip')] };

    const events: CompletionProgress[] = [];
    const writtenIds: string[] = [];
    const result = await completeFromTakeout(root as unknown as FileSystemDirectoryHandle, source, {
      onProgress: (p) => events.push({ ...p }),
      writeNotes: (c) => {
        writtenIds.push(c.chat.id);
      },
    });

    expect(result.prompts).toBe(3);
    expect(result.unmatched).toBe(2);
    expect(result.chats).toHaveLength(2);

    const mdComp = result.chats[0]!;
    expect(mdComp.files).toEqual([
      {
        time: '2026-08-01T10:00:15Z',
        takeoutName: 'report-0123456789abcdef.pdf',
        path: 'files/report (2).pdf',
      },
    ]);
    expect(mdComp.prompts).toHaveLength(1);
    expect(mdComp.prompts[0]!.links).toEqual([
      { takeoutName: 'absent-0123456789abcdef.txt', path: null },
    ]);

    // JSON-only chat takes no section: missing prompt's copied file moves into files, prompts becomes empty
    const jsonComp = result.chats[1]!;
    expect(jsonComp.prompts).toEqual([]);
    expect(jsonComp.files).toEqual([
      {
        time: '2026-08-02T11:00:00Z',
        takeoutName: 'slide-0123456789abcdef.pdf',
        path: 'files/slide.pdf',
      },
    ]);

    expect(writtenIds).toEqual([CHAT_MD, CHAT_JSON]);
    expect(mdDir.dirs.get('files')?.files.has('report (2).pdf')).toBe(true);
    expect(jsonDir.dirs.get('files')?.files.has('slide.pdf')).toBe(true);
    expect(events[0]).toEqual({ phase: 'activity', done: 0 });
    expect(events[events.length - 1]).toEqual({ phase: 'writing', done: 2, total: 2 });
  });

  it('records all copied files for the same chat when unpacked from the same zip chunk', async () => {
    const mdNote = [
      '---',
      'title: Multi File Chat',
      'platform: gemini',
      `url: https://gemini.google.com/app/${CHAT_MD}`,
      'created: 2026-08-01T12:00:00Z',
      'tags: [ai-chat]',
      '---',
      '',
      '## User \u00b7 2026-08-01 12:00',
      '',
      'Hello',
      '',
    ].join('\n');

    const root = new MemDir('archive').addDir(new MemDir('multi').addFile('note.md', mdNote));
    const activity = [
      {
        title: 'Prompted two files',
        time: '2026-08-01T12:30:00Z',
        details: [{ url: `https://gemini.google.com/app/${CHAT_MD}` }],
        safeHtmlItem: [{ html: '<p>Done</p>' }],
        attachedFiles: ['alpha-0123456789abcdef.txt', 'beta-abcdef0123456789.txt'],
      },
    ];
    const zipBytes = zipSync({
      'Takeout/Gemini Apps/MyActivity.json': strToU8(JSON.stringify(activity)),
      'Takeout/Gemini Apps/alpha-0123456789abcdef.txt': strToU8('AAA'),
      'Takeout/Gemini Apps/beta-abcdef0123456789.txt': strToU8('BBB'),
    });

    const result = await completeFromTakeout(root as unknown as FileSystemDirectoryHandle, {
      kind: 'files',
      files: [new File([zipBytes], 'takeout.zip')],
    });

    expect(result.chats).toHaveLength(1);
    expect(result.chats[0]!.prompts[0]!.links).toEqual([
      { takeoutName: 'alpha-0123456789abcdef.txt', path: 'files/alpha.txt' },
      { takeoutName: 'beta-abcdef0123456789.txt', path: 'files/beta.txt' },
    ]);
  });
});
