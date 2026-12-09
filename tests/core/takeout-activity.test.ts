import { describe, expect, it } from 'vitest';
import { takeoutChatIds, takeoutPrompts } from '../../src/core/takeout/activity-log';
import { localMinute, minuteAt, noteMinute, offsetOf } from '../../src/core/takeout/clock';
import {
  SECTION_END,
  SECTION_START,
  chatIdOf,
  cleanName,
  fileStem,
  isImageFile,
  linkedFiles,
  withoutSection,
} from '../../src/core/takeout/markers';
import { imageSize } from '../../src/core/takeout/picture-size';

const CHAT_A = '0123456789abcdef';
const CHAT_B = 'fedcba9876543210';
const CHAT_C = 'a1b2c3d4e5f60718';

describe('takeoutChatIds', () => {
  it('returns empty for non-arrays and skips non-objects', () => {
    expect(takeoutChatIds(null)).toEqual([]);
    expect(takeoutChatIds({ a: 1 })).toEqual([]);
    expect(takeoutChatIds([null, 42, 'str', []])).toEqual([]);
  });

  it('orders chat ids by latest time descending and keeps first-seen order on ties', () => {
    const records = [
      {
        time: '2026-04-01T08:00:00Z',
        titleUrl: `https://gemini.google.com/app/${CHAT_A}`,
      },
      {
        time: '2026-04-02T09:00:00Z',
        details: [
          null,
          { url: `https://gemini.google.com/u/2/app/${CHAT_B}?hl=en` },
          { url: `https://gemini.google.com/app/${CHAT_C}#top` },
        ],
      },
      {
        time: '2026-04-03T10:00:00Z',
        titleUrl: `https://gemini.google.com/app/${CHAT_A}/extra`,
      },
      // Invalid links that must be ignored
      {
        time: '2026-04-05T00:00:00Z',
        titleUrl: `http://gemini.google.com/app/${CHAT_C}`,
        details: [
          { url: 'https://gemini.google.com/app/0123456789ABCDEF' },
          { url: `https://gemini.google.com/app/${CHAT_C}0` },
          { url: `https://other.example/app/${CHAT_C}` },
        ],
      },
    ];

    expect(takeoutChatIds(records)).toEqual([CHAT_A, CHAT_B, CHAT_C]);
  });

  it('treats missing or non-string time as empty string', () => {
    const records = [
      { titleUrl: `https://gemini.google.com/app/${CHAT_A}` },
      { time: '2026-01-01T00:00:00Z', titleUrl: `https://gemini.google.com/app/${CHAT_B}` },
    ];
    expect(takeoutChatIds(records)).toEqual([CHAT_B, CHAT_A]);
  });
});

describe('takeoutPrompts', () => {
  it('filters multi-chat, missing-time, and empty records, then strips dominant leading word', () => {
    const mk = (i: number, title: string, time: string) => ({
      title,
      time,
      details: [{ url: `https://gemini.google.com/app/${CHAT_A}` }],
      safeHtmlItem: [{ html: `<p>reply ${i}</p>` }],
    });

    const records = [
      mk(1, 'Запрос  alpha', '2026-05-02T10:00:00Z'),
      mk(2, 'Запрос beta', '2026-05-01T10:00:00Z'),
      mk(3, 'Запрос', '2026-05-01T11:00:00Z'),
      mk(4, 'Запрос\tdelta', '2026-05-01T12:00:00Z'), // tab after word: kept as-is
      mk(5, 'Other gamma', '2026-05-01T13:00:00Z'),
      // Multi-chat record: skipped
      {
        title: 'Cleared',
        time: '2026-05-01T09:00:00Z',
        titleUrl: `https://gemini.google.com/app/${CHAT_A}`,
        details: [{ url: `https://gemini.google.com/app/${CHAT_B}` }],
        safeHtmlItem: [{ html: 'gone' }],
      },
      // Empty answer and no files: skipped
      {
        title: 'Empty',
        time: '2026-05-01T08:00:00Z',
        titleUrl: `https://gemini.google.com/app/${CHAT_A}`,
      },
      // Two empty safeHtmlItems join to "\n" (non-empty)
      {
        title: 'Запрос blank items',
        time: '2026-05-01T07:00:00Z',
        titleUrl: `https://gemini.google.com/app/${CHAT_A}`,
        safeHtmlItem: [null, {}],
        attachedFiles: ['', 'doc-0123456789abcdef.pdf'],
        imageFile: 'snap-0123456789abcdef.png',
      },
    ];

    const out = takeoutPrompts(records);
    expect(out.map((p) => p.text)).toEqual([
      'blank items',
      'beta',
      '',
      'Запрос\tdelta',
      'Other gamma',
      'alpha',
    ]);
    expect(out[0]?.answer).toBe('\n');
    expect(out[0]?.files).toEqual(['doc-0123456789abcdef.pdf', 'snap-0123456789abcdef.png']);
  });

  it('falls back to Prompted when fewer than 5 prompts exist', () => {
    const records = [
      {
        title: 'Prompted hello world',
        time: '2026-01-01T00:00:00Z',
        titleUrl: `https://gemini.google.com/app/${CHAT_A}`,
        imageFile: 'pic.png',
      },
      {
        title: 'Asked something else',
        time: '2026-01-01T00:01:00Z',
        titleUrl: `https://gemini.google.com/app/${CHAT_A}`,
        imageFile: 'pic2.png',
      },
    ];
    expect(takeoutPrompts(records).map((p) => p.text)).toEqual([
      'hello world',
      'Asked something else',
    ]);
  });
});

describe('imageSize', () => {
  it('reads PNG dimensions from a subarray view', () => {
    const buf = new Uint8Array(40);
    const png = buf.subarray(5, 35);
    png.set([0x89, 0x50, 0x4e, 0x47], 0);
    png.set([0x49, 0x48, 0x44, 0x52], 12);
    const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
    dv.setUint32(16, 1280, false);
    dv.setUint32(20, 720, false);
    expect(imageSize(png)).toEqual([1280, 720]);
    expect(imageSize(png.subarray(0, 22))).toBeNull();
  });

  it('reads GIF dimensions', () => {
    const gif = new Uint8Array(12);
    gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00], 0);
    expect(imageSize(gif)).toEqual([320, 240]);
  });

  it('reads WebP VP8, VP8L, and VP8X dimensions', () => {
    const makeWebp = (fourcc: string, len: number): Uint8Array => {
      const b = new Uint8Array(len);
      b.set([0x52, 0x49, 0x46, 0x46], 0);
      b.set([0x57, 0x45, 0x42, 0x50], 8);
      for (let i = 0; i < 4; i++) b[12 + i] = fourcc.charCodeAt(i);
      return b;
    };

    const vp8 = makeWebp('VP8 ', 32);
    const dv8 = new DataView(vp8.buffer);
    dv8.setUint16(26, 0xc000 | 640, true);
    dv8.setUint16(28, 0x8000 | 480, true);
    expect(imageSize(vp8)).toEqual([640, 480]);

    const vp8l = makeWebp('VP8L', 28);
    const packed = ((300 - 1) & 0x3fff) | (((200 - 1) & 0x3fff) << 14);
    new DataView(vp8l.buffer).setUint32(21, packed >>> 0, true);
    expect(imageSize(vp8l)).toEqual([300, 200]);

    const vp8x = makeWebp('VP8X', 26); // short buffer: missing bytes read as 0
    vp8x[24] = 99;
    expect(imageSize(vp8x)).toEqual([100, 1]);

    expect(imageSize(makeWebp('XXXX', 30))).toBeNull();
  });

  it('reads JPEG dimensions across fill bytes and non-frame markers', () => {
    const jpeg = new Uint8Array([
      0xff,
      0xd8, // SOI
      0xff,
      0xe0,
      0x00,
      0x04,
      0x00,
      0x00, // APP0 (length 4 -> skip 6)
      0xff,
      0xff,
      0xc2, // fill byte + SOF2
      0x00,
      0x0b,
      0x08, // length + precision
      0x01,
      0x90, // height = 400
      0x02,
      0x58, // width = 600
      0x03,
      0x00,
      0x00,
    ]);
    expect(imageSize(jpeg)).toEqual([600, 400]);
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
});

describe('clock helpers', () => {
  it('formats localMinute and minuteAt with offsets and time zones', () => {
    const d = new Date('2026-06-15T12:30:00Z');
    expect(localMinute(d, 'UTC')).toBe('2026-06-15 12:30');
    expect(localMinute(new Date(NaN), 'UTC')).toBe('Invalid Date');
    expect(minuteAt(d, 150)).toBe('2026-06-15 15:00');
    expect(minuteAt(d, -120)).toBe('2026-06-15 10:30');
    expect(() => minuteAt(new Date(NaN), 0)).toThrow(RangeError);
  });

  it('parses offsetOf and noteMinute', () => {
    expect(offsetOf(null)).toBeUndefined();
    expect(offsetOf('2026-01-01T00:00:00Z')).toBe(0);
    expect(offsetOf('2026-01-01T00:00:00z')).toBeUndefined();
    expect(offsetOf('2026-01-01T00:00:00+05:30')).toBe(330);
    expect(offsetOf('2026-01-01T00:00:00-0400')).toBe(-240);
    expect(offsetOf('2026-01-01T00:00:00+99:99')).toBe(6039);

    expect(noteMinute(null)).toBeNull();
    expect(noteMinute('')).toBeNull();
    expect(noteMinute('2026-07-08 09:10:55 extra')).toBe('2026-07-08 09:10');
    expect(noteMinute('2026-07-08T09:10:00Z', 'UTC', 60)).toBe('2026-07-08 10:10');
    expect(noteMinute('not-a-date')).toBeNull();
  });
});

describe('markers, names, and links', () => {
  it('cleans Takeout names, computes stems, checks image names, and extracts chat ids', () => {
    expect(cleanName('report-0123456789abcdef.pdf')).toBe('report.pdf');
    expect(cleanName('clip-0123456789ABCDEF')).toBe('clip');
    expect(cleanName('archive-0123456789abcdef.tar.gz')).toBe('archive-0123456789abcdef.tar.gz');

    expect(fileStem('files/Photo.PNG')).toBe('photo');
    expect(fileStem('.env')).toBe('.env');
    expect(isImageFile('shot.WEBP')).toBe(true);
    expect(isImageFile('notes.txt')).toBe(false);

    expect(chatIdOf(null)).toBeNull();
    expect(chatIdOf(`prefix https://gemini.google.com/u/1/gem/coder/${CHAT_A}999`)).toBe(CHAT_A);
    expect(chatIdOf(`https://gemini.google.com/app/${CHAT_B}`)).toBe(CHAT_B);
    expect(chatIdOf('https://gemini.google.com/app/0123456789ABCDEF')).toBeNull();
  });

  it('strips existing Takeout sections and extracts linked files outside the section', () => {
    const raw = [
      'Body [one](files/a%20b.png) and <a href="files/c.pdf">c</a> and [dup](files/a%20b.png)',
      'bad encoding [x](files/%E0%A4%A.txt)',
      '',
      SECTION_START,
      '[ignored](files/inside.png)',
      SECTION_END,
      '</body>',
    ].join('\n');

    expect(withoutSection('plain text')).toBe('plain text');
    expect(withoutSection(raw)).toBe(
      'Body [one](files/a%20b.png) and <a href="files/c.pdf">c</a> and [dup](files/a%20b.png)\nbad encoding [x](files/%E0%A4%A.txt)\n</body>\n',
    );
    expect(withoutSection(`top  \n\n${SECTION_START}\ndangling`)).toBe('top\n');
    expect(linkedFiles(raw)).toEqual(['files/a b.png', 'files/c.pdf', 'files/%E0%A4%A.txt']);
  });
});
