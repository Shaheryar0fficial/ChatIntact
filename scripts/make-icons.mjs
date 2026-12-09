// Builds the toolbar and store icons from assets/logo.png.
//
// The logo is trimmed to the pixels it actually draws, then shrunk to each size by
// averaging the source area under every output pixel. The 128 px icon follows the Chrome
// Web Store rule of 96x96 artwork inside 16 px of transparent margin; a faint white glow
// around it keeps the dark tile visible on dark backgrounds. The smaller icons fill their
// whole square. PNG is read and written by hand, so no image package is needed.
//
// Usage: npm run icons

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';

const LOGO_FILE = 'assets/logo.png';
const OUTPUT_DIR = 'public/icons';
const ICON_SIZES = [16, 32, 48, 128];
/** Transparent margin (px per side) for the sizes that need one. */
const MARGINS = new Map([[128, 16]]);
const GLOW = { blurRadius: 3, strength: 0.45 };
/** Pixels with less opacity than this do not count as part of the drawing. */
const VISIBLE_ALPHA = 0.02;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// ---------------------------------------------------------------- reading PNG

function* pngChunks(file) {
  let offset = 8;
  while (offset < file.length) {
    const size = file.readUInt32BE(offset);
    yield {
      kind: file.toString('ascii', offset + 4, offset + 8),
      payload: file.subarray(offset + 8, offset + 8 + size),
    };
    offset += size + 12;
  }
}

/** How each PNG scanline filter turns a stored byte back into the original one. */
const UNFILTER = [
  (_left, _up, _upLeft) => 0,
  (left) => left,
  (_left, up) => up,
  (left, up) => (left + up) >> 1,
  (left, up, upLeft) => {
    const estimate = left + up - upLeft;
    const dLeft = Math.abs(estimate - left);
    const dUp = Math.abs(estimate - up);
    const dUpLeft = Math.abs(estimate - upLeft);
    if (dLeft <= dUp && dLeft <= dUpLeft) return left;
    return dUp <= dUpLeft ? up : upLeft;
  },
];

/** An 8-bit RGB or RGBA PNG (not interlaced) as { width, height, rgba }. */
function readPng(file) {
  let header = null;
  const compressed = [];
  for (const { kind, payload } of pngChunks(file)) {
    if (kind === 'IHDR') {
      header = {
        width: payload.readUInt32BE(0),
        height: payload.readUInt32BE(4),
        depth: payload[8],
        colorType: payload[9],
        interlace: payload[12],
      };
    } else if (kind === 'IDAT') {
      compressed.push(payload);
    }
  }
  const { width, height, depth, colorType, interlace } = header;
  if (depth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`${LOGO_FILE}: only 8-bit RGB or RGBA without interlacing`);
  }
  const bytesPerPixel = colorType === 6 ? 4 : 3;
  const lineLength = width * bytesPerPixel;
  const stream = inflateSync(Buffer.concat(compressed));
  const rgba = new Uint8Array(width * height * 4).fill(255);
  let above = new Uint8Array(lineLength);
  for (let y = 0; y < height; y++) {
    const start = y * (lineLength + 1);
    const unfilter = UNFILTER[stream[start]];
    const line = new Uint8Array(lineLength);
    for (let i = 0; i < lineLength; i++) {
      const hasLeft = i >= bytesPerPixel;
      const guess = unfilter(
        hasLeft ? line[i - bytesPerPixel] : 0,
        above[i],
        hasLeft ? above[i - bytesPerPixel] : 0,
      );
      line[i] = (stream[start + 1 + i] + guess) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      rgba.set(line.subarray(x * bytesPerPixel, (x + 1) * bytesPerPixel), (y * width + x) * 4);
    }
    above = line;
  }
  return { width, height, rgba };
}

// -------------------------------------------------------------------- drawing

/** The logo with colours scaled by opacity, plus the rectangle that holds its drawing. */
function trimLogo({ width, height, rgba }) {
  const weighted = new Float64Array(width * height * 4);
  const bounds = { left: width, top: height, right: 0, bottom: 0 };
  for (let n = 0; n < width * height; n++) {
    const at = n * 4;
    const opacity = rgba[at + 3] / 255;
    if (opacity > VISIBLE_ALPHA) {
      const x = n % width;
      const y = (n - x) / width;
      bounds.left = Math.min(bounds.left, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.right = Math.max(bounds.right, x);
      bounds.bottom = Math.max(bounds.bottom, y);
    }
    weighted.set([rgba[at] * opacity, rgba[at + 1] * opacity, rgba[at + 2] * opacity, opacity], at);
  }
  const { left, top, right, bottom } = bounds;
  return { width, weighted, frame: { x0: left, y0: top, x1: right + 1, y1: bottom + 1 } };
}

/** The trimmed logo shrunk (or grown) to an edge x edge RGBA image. */
function renderIcon(logo, edge) {
  const { x0, y0, x1, y1 } = logo.frame;
  // Leave half an output pixel around the drawing so its rounded corners survive.
  const slack = 0.5 / edge;
  const span = Math.max(x1 - x0, y1 - y0) / (1 - 2 * slack);
  const originX = (x0 + x1) / 2 - span / 2;
  const originY = (y0 + y1) / 2 - span / 2;
  const step = span / edge;
  const totalSource = logo.weighted.length / 4;
  const image = Buffer.alloc(edge * edge * 4);

  for (let row = 0; row < edge; row++) {
    for (let col = 0; col < edge; col++) {
      const fromX = originX + col * step;
      const fromY = originY + row * step;
      const sum = [0, 0, 0, 0];
      let covered = 0;
      for (let sy = Math.floor(fromY); sy < Math.ceil(fromY + step); sy++) {
        const tall = Math.min(sy + 1, fromY + step) - Math.max(sy, fromY);
        for (let sx = Math.floor(fromX); sx < Math.ceil(fromX + step); sx++) {
          const wide = Math.min(sx + 1, fromX + step) - Math.max(sx, fromX);
          covered += wide * tall;
          const outside = sx < 0 || sy < 0 || sx >= logo.width;
          if (outside || sy * logo.width + sx >= totalSource) continue;
          const source = (sy * logo.width + sx) * 4;
          for (let channel = 0; channel < 4; channel++) {
            sum[channel] += logo.weighted[source + channel] * wide * tall;
          }
        }
      }
      const opacity = sum[3] / covered;
      const target = (row * edge + col) * 4;
      if (opacity > 0) {
        for (let channel = 0; channel < 3; channel++) {
          image[target + channel] = Math.round(sum[channel] / covered / opacity);
        }
      }
      image[target + 3] = Math.round(opacity * 255);
    }
  }
  return image;
}

/** A box blur of an edge x edge map: a horizontal pass, then a vertical one. */
function boxBlur(map, edge, radius) {
  const window = 2 * radius + 1;
  const pass = (input, alongRows) => {
    const output = new Float64Array(edge * edge);
    for (let line = 0; line < edge; line++) {
      for (let pos = 0; pos < edge; pos++) {
        let total = 0;
        for (let offset = -radius; offset <= radius; offset++) {
          const other = pos + offset;
          if (other < 0 || other >= edge) continue;
          total += input[alongRows ? line * edge + other : other * edge + line];
        }
        output[alongRows ? line * edge + pos : pos * edge + line] = total / window;
      }
    }
    return output;
  };
  return pass(pass(map, true), false);
}

/** Centres `art` (inner x inner) on an edge x edge canvas and adds the soft white glow. */
function addMarginAndGlow(art, inner, edge) {
  const margin = (edge - inner) / 2;
  const opacity = new Float64Array(edge * edge);
  for (let y = 0; y < inner; y++) {
    for (let x = 0; x < inner; x++) {
      opacity[(y + margin) * edge + x + margin] = art[(y * inner + x) * 4 + 3] / 255;
    }
  }
  const halo = boxBlur(boxBlur(opacity, edge, GLOW.blurRadius), edge, GLOW.blurRadius);
  const canvas = Buffer.alloc(edge * edge * 4);
  for (let y = 0; y < edge; y++) {
    for (let x = 0; x < edge; x++) {
      const onArt = x >= margin && y >= margin && x < margin + inner && y < margin + inner;
      const artAt = onArt ? ((y - margin) * inner + (x - margin)) * 4 : -1;
      const own = opacity[y * edge + x];
      const glow = Math.min(1, halo[y * edge + x] * GLOW.strength) * (1 - own);
      const combined = own + glow;
      if (combined <= 0) continue;
      const target = (y * edge + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const colour = onArt ? art[artAt + channel] : 0;
        canvas[target + channel] = Math.round((colour * own + 255 * glow) / combined);
      }
      canvas[target + 3] = Math.round(combined * 255);
    }
  }
  return canvas;
}

// -------------------------------------------------------------- writing a PNG

const CRC_LOOKUP = new Uint32Array(256).map((_, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function checksum(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_LOOKUP[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function pngChunk(kind, payload) {
  const labelled = Buffer.concat([Buffer.from(kind, 'ascii'), payload]);
  const before = Buffer.alloc(4);
  const after = Buffer.alloc(4);
  before.writeUInt32BE(payload.length);
  after.writeUInt32BE(checksum(labelled));
  return Buffer.concat([before, labelled, after]);
}

function writePng(edge, rgba) {
  const lines = [];
  for (let y = 0; y < edge; y++) {
    lines.push(Buffer.from([0]), rgba.subarray(y * edge * 4, (y + 1) * edge * 4));
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(edge, 0);
  header.writeUInt32BE(edge, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8 bits per channel, RGBA
  return Buffer.concat([
    Buffer.from(PNG_SIGNATURE),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.concat(lines))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ----------------------------------------------------------------------- main

const logo = trimLogo(readPng(readFileSync(LOGO_FILE)));
mkdirSync(OUTPUT_DIR, { recursive: true });
for (const edge of ICON_SIZES) {
  const margin = MARGINS.get(edge) ?? 0;
  const inner = edge - 2 * margin;
  const picture =
    margin > 0 ? addMarginAndGlow(renderIcon(logo, inner), inner, edge) : renderIcon(logo, edge);
  const file = `${OUTPUT_DIR}/icon-${edge}.png`;
  writeFileSync(file, writePng(edge, picture));
  console.log(file);
}
