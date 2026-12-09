/** Width and height of a picture, read from its first bytes. */

export type PictureSize = [width: number, height: number];

/** A cursor over bytes: positions count from the view's own start. */
class Cursor {
  constructor(private readonly bytes: Uint8Array) {}

  get length(): number {
    return this.bytes.length;
  }

  /** The byte at `at`, or 0 past the end. */
  byte(at: number): number {
    return this.bytes[at] ?? 0;
  }

  is(at: number, text: string): boolean {
    for (let i = 0; i < text.length; i++)
      if (this.byte(at + i) !== text.charCodeAt(i)) return false;
    return true;
  }

  /** A number of `size` bytes, or null when it does not fit. */
  number(at: number, size: number, littleEndian: boolean): number | null {
    if (at + size > this.bytes.length) return null;
    let value = 0;
    for (let i = 0; i < size; i++) {
      const b = this.bytes[littleEndian ? at + size - 1 - i : at + i]!;
      value = value * 256 + b;
    }
    return value;
  }

  /** Three bytes, little-endian, with missing bytes as 0. */
  triple(at: number): number {
    return this.byte(at) | (this.byte(at + 1) << 8) | (this.byte(at + 2) << 16);
  }
}

function both(a: number | null, b: number | null): PictureSize | null {
  return a === null || b === null ? null : [a, b];
}

function webpSize(c: Cursor): PictureSize | null {
  if (c.is(12, 'VP8 ')) {
    const w = c.number(26, 2, true);
    const h = c.number(28, 2, true);
    return both(w === null ? null : w & 0x3fff, h === null ? null : h & 0x3fff);
  }
  if (c.is(12, 'VP8L')) {
    const packed = c.number(21, 4, true);
    return packed === null
      ? null
      : [(packed & 0x3fff) + 1, (Math.floor(packed / 0x4000) & 0x3fff) + 1];
  }
  if (c.is(12, 'VP8X')) return [c.triple(24) + 1, c.triple(27) + 1];
  return null;
}

/** Start-of-frame markers: C0 to CF, except the table and arithmetic-coding ones. */
const isFrameMarker = (m: number) =>
  m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

function jpegSize(c: Cursor): PictureSize | null {
  let at = 2;
  while (at + 9 < c.length) {
    if (c.byte(at) !== 0xff) return null;
    const marker = c.byte(at + 1);
    if (marker === 0xff) {
      at += 1;
    } else if (isFrameMarker(marker)) {
      return both(c.number(at + 7, 2, false), c.number(at + 5, 2, false));
    } else {
      at += 2 + (c.number(at + 2, 2, false) ?? 0);
    }
  }
  return null;
}

export function imageSize(bytes: Uint8Array): PictureSize | null {
  const c = new Cursor(bytes);
  if (c.byte(0) === 0x89 && c.is(1, 'PNG') && c.is(12, 'IHDR')) {
    return both(c.number(16, 4, false), c.number(20, 4, false));
  }
  if (c.is(0, 'GIF8')) return both(c.number(6, 2, true), c.number(8, 2, true));
  if (c.is(0, 'RIFF') && c.is(8, 'WEBP')) return webpSize(c);
  if (c.byte(0) === 0xff && c.byte(1) === 0xd8) return jpegSize(c);
  return null;
}
