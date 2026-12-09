import { describe, expect, it } from 'vitest';
import type { Chat, ChatFile } from '../../src/core/model/chat';
import {
  correctPictureNames,
  lacksExtension,
  pictureDimensions,
  renameForMime,
  sniffPicture,
} from '../../src/core/images/sniff';

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

function png(width: number, height: number) {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}

describe('sniffPicture', () => {
  it('recognises the four types', () => {
    expect(sniffPicture(bytes(0xff, 0xd8, 0xff, 0xe1))).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
    expect(sniffPicture(png(1, 1))).toEqual({ mime: 'image/png', ext: 'png' });
    expect(sniffPicture(bytes(...text('GIF89a')))).toEqual({ mime: 'image/gif', ext: 'gif' });
    expect(sniffPicture(bytes(...text('RIFF'), 1, 2, 3, 4, ...text('WEBPVP8 ')))).toEqual({
      mime: 'image/webp',
      ext: 'webp',
    });
  });

  it('returns null for anything else', () => {
    expect(sniffPicture(bytes())).toBeNull();
    expect(sniffPicture(bytes(...text('RIFF'), 0, 0, 0, 0, ...text('WAVE')))).toBeNull();
    expect(sniffPicture(bytes(0xff, 0xd8))).toBeNull();
  });
});

describe('pictureDimensions', () => {
  it('reads PNG and GIF headers', () => {
    expect(pictureDimensions(png(3000, 70000))).toEqual({ width: 3000, height: 70000 });
    expect(pictureDimensions(png(1, 1).slice(0, 23))).toBeNull();
    const gif = bytes(...text('GIF87a'), 0x2c, 0x01, 0x90, 0x00);
    expect(pictureDimensions(gif)).toEqual({ width: 300, height: 144 });
    expect(pictureDimensions(gif.slice(0, 9))).toBeNull();
  });

  it('walks JPEG segments to the frame header', () => {
    const jpeg = bytes(
      0xff,
      0xd8,
      0xff,
      0xe0,
      0x00,
      0x04,
      0xaa,
      0xbb, // APP0, 4 bytes long
      0xff,
      0xc4,
      0x00,
      0x03,
      0x00, // a Huffman table: not a frame
      0xff,
      0xc2,
      0x00,
      0x11,
      0x08,
      0x02,
      0x58,
      0x03,
      0x20,
      0x03,
      0x00, // progressive frame
    );
    expect(pictureDimensions(jpeg)).toEqual({ width: 800, height: 600 });
  });

  it('gives up on broken JPEG data and WebP', () => {
    expect(
      pictureDimensions(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0x12, 0, 0, 0)),
    ).toBeNull();
    expect(pictureDimensions(bytes(0xff, 0xd8, 0xff, 0xc0, 0, 0, 0, 0))).toBeNull();
    expect(pictureDimensions(bytes(...text('RIFF'), 0, 0, 0, 0, ...text('WEBP')))).toBeNull();
  });
});

describe('renameForMime', () => {
  it.each([
    ['holiday.heic', 'image/jpeg', 'holiday.jpg'],
    ['holiday.JPEG', 'image/jpeg', 'holiday.JPEG'],
    ['scan.png', 'image/webp', 'scan.webp'],
    ['scan', 'image/png', 'scan.png'],
    ['report.v2', 'image/gif', 'report.v2.gif'],
    ['.bashrc', 'image/png', '.bashrc.png'],
    ['scan.png', 'application/pdf', 'scan.png'],
  ])('%s as %s → %s', (name, mime, expected) => {
    expect(renameForMime(name, mime)).toBe(expected);
  });
});

describe('lacksExtension', () => {
  it.each([
    ['photo', true],
    ['photo.', true],
    ['photo.jpeg', false],
    ['photo.mp4', false],
    ['photo.backup', true],
    ['photo.j_g', true],
  ])('%s → %s', (name, expected) => {
    expect(lacksExtension(name)).toBe(expected);
  });
});

describe('correctPictureNames', () => {
  const file = (id: string, name: string, extra: Partial<ChatFile> = {}): ChatFile => ({
    id,
    name,
    origin: 'image',
    source: { kind: 'url', url: `https://cdn.example/${id}` },
    ...extra,
  });

  it('renames re-encoded and extensionless images in place', async () => {
    const files = {
      squashed: file('f1', 'garden.png', { note: 'recompressed' }),
      bare: file('f2', 'diagram'),
      fine: file('f3', 'chart.png'),
      offline: file('f4', 'mystery'),
      textOnly: file('f5', 'memo', { source: { kind: 'text', text: 'hi', mime: 'text/plain' } }),
      branched: file('f6', 'sketch'),
    };
    const chat: Chat = {
      id: 'c',
      platform: 'claude',
      title: 't',
      createdAt: null,
      updatedAt: null,
      url: 'u',
      messages: [
        {
          id: 'm',
          role: 'user',
          createdAt: null,
          blocks: [],
          attachments: [files.squashed, files.bare, files.fine, files.offline, files.textOnly],
        },
      ],
      branches: [
        {
          forkAfterMessageId: 'm',
          messages: [
            { id: 'b', role: 'user', createdAt: null, blocks: [], attachments: [files.branched] },
          ],
        },
      ],
    };
    const asked: string[] = [];
    await correctPictureNames(chat, (url) => {
      asked.push(url);
      if (url.endsWith('f4')) return Promise.reject(new Error('offline'));
      return Promise.resolve(url.endsWith('f6') ? 'image/gif' : 'image/webp');
    });
    expect(asked).toEqual([
      'https://cdn.example/f1',
      'https://cdn.example/f2',
      'https://cdn.example/f4',
      'https://cdn.example/f6',
    ]);
    expect(files.squashed).toMatchObject({ name: 'garden.webp', mime: 'image/webp' });
    expect(files.bare).toMatchObject({ name: 'diagram.webp', mime: 'image/webp' });
    expect(files.fine.name).toBe('chart.png');
    expect(files.offline).toEqual(file('f4', 'mystery'));
    expect(files.textOnly.name).toBe('memo');
    expect(files.branched).toMatchObject({ name: 'sketch.gif', mime: 'image/gif' });
  });
});
