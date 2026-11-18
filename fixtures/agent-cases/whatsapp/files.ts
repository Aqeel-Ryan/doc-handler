/**
 * Synthetic files for the WhatsApp cases (EV2). Generated in code, never committed as binaries, and obviously made up:
 * no text, no real company, no person. No PDFs here (gate G2: synthetic PDFs and their recordings come later).
 *
 *   png        a real, decodable PNG: a plain page with filled boxes at page-normalised positions (0 to 1, origin top
 *              left, the same units as extracted_field.bbox). A reading-check page has one dark box per held field, at
 *              that field's bbox from the case file, so a crop of the bbox can be checked for dark pixels.
 *   webp/ogg/xlsx  the right magic bytes and a short synthetic body: enough for type sniffing, not a real sticker,
 *              voice note or spreadsheet.
 */
import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';

export interface Bbox { x0: number; y0: number; x1: number; y1: number }
export type Rgb = [number, number, number];

export type FileSpec =
  | { kind: 'png'; width: number; height: number; background?: Rgb; boxes?: Array<{ bbox: Bbox; color?: Rgb }> }
  | { kind: 'webp' | 'ogg' | 'xlsx'; tag: string };

export const MIME: Record<FileSpec['kind'], string> = {
  png: 'image/png', webp: 'image/webp', ogg: 'audio/ogg', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export const WHITE: Rgb = [250, 250, 248];
export const INK: Rgb = [24, 24, 28];

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** Pixel box of a normalised bbox on a width x height page (inclusive start, exclusive end). */
export function pixelBox(bbox: Bbox, width: number, height: number) {
  return {
    x0: Math.max(0, Math.floor(bbox.x0 * width)), y0: Math.max(0, Math.floor(bbox.y0 * height)),
    x1: Math.min(width, Math.ceil(bbox.x1 * width)), y1: Math.min(height, Math.ceil(bbox.y1 * height)),
  };
}

/** An RGB, 8-bit, non-interlaced PNG. */
export function png(spec: Extract<FileSpec, { kind: 'png' }>): Uint8Array {
  const { width, height } = spec;
  const bg = spec.background ?? WHITE;
  const row = width * 3 + 1;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    raw[y * row] = 0; // filter: none
    for (let x = 0; x < width; x++) raw.set(bg, y * row + 1 + x * 3);
  }
  for (const b of spec.boxes ?? []) {
    const p = pixelBox(b.bbox, width, height);
    for (let y = p.y0; y < p.y1; y++) for (let x = p.x0; x < p.x1; x++) raw.set(b.color ?? INK, y * row + 1 + x * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // bit depth 8, colour type RGB
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array()),
  ]));
}

/** Decodes a PNG written by png() (RGB, filter none). For tests that check a crop or the page's brightness. */
export function decodePng(bytes: Uint8Array): { width: number; height: number; pixel: (x: number, y: number) => Rgb } {
  const b = Buffer.from(bytes);
  let off = 8, width = 0, height = 0;
  const idat: Buffer[] = [];
  while (off < b.length) {
    const len = b.readUInt32BE(off);
    const type = b.toString('ascii', off + 4, off + 8);
    const data = b.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); }
    if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const row = width * 3 + 1;
  return { width, height, pixel: (x, y) => [raw[y * row + 1 + x * 3]!, raw[y * row + 2 + x * 3]!, raw[y * row + 3 + x * 3]!] };
}

/** Mean luminance from 0 (black) to 1 (white), sampled on a grid. */
export function meanLuminance(bytes: Uint8Array, step = 8): number {
  const img = decodePng(bytes);
  let sum = 0, n = 0;
  for (let y = 0; y < img.height; y += step) for (let x = 0; x < img.width; x += step) {
    const [r, g, bl] = img.pixel(x, y);
    sum += (0.2126 * r + 0.7152 * g + 0.0722 * bl) / 255;
    n++;
  }
  return n ? sum / n : 0;
}

const MAGIC: Record<'webp' | 'ogg' | 'xlsx', (body: Buffer) => Buffer> = {
  webp: (body) => {
    const head = Buffer.alloc(12);
    head.write('RIFF', 0, 'ascii');
    head.writeUInt32LE(body.length + 4, 4);
    head.write('WEBP', 8, 'ascii');
    return Buffer.concat([head, body]);
  },
  ogg: (body) => Buffer.concat([Buffer.from('OggS', 'ascii'), Buffer.from([0, 2]), body]),
  xlsx: (body) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), body]),
};

/** The bytes of one file spec. Same spec, same bytes: that is how the duplicate cases are made. */
export function fileBytes(spec: FileSpec): Uint8Array {
  if (spec.kind === 'png') return png(spec);
  return new Uint8Array(MAGIC[spec.kind](Buffer.from(`synthetic ${spec.kind} for WhatsApp tests: ${spec.tag}`, 'utf8')));
}

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
