import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BBox, LayoutBlock, LayoutDoc, OcrProvider } from '@marsa/kernel';
import { preprocessImage, type PreprocessOptions, type PreprocessResult } from './image-preprocess.ts';
import { splitPages } from './page-split.ts';
import { rasterisePdf } from './pdf-raster.ts';

/**
 * OcrProvider for scans and photos (docs/archive/NEXT-OCR-AND-UI.md, slice 2). Each page is cleaned up
 * (preprocessImage), read by a self-hosted OCR sidecar (services/ocr/README.md), and the engine's
 * boxes are mapped back onto the page as the viewer displays it, so a cited block highlights the
 * right region of the original upload.
 *
 * Record/replay like the LLM cassettes: the key covers the engine, the preprocessing version and
 * the page bytes; the recording holds the engine response and the preprocessing geometry, so
 * replay needs neither the sidecar nor any image processing.
 */
export const PREPROCESS_VERSION = 'pre-2026-11-20.1'; // flatten light + automatic denoise on by default; changing it makes every OCR recording miss

export type OcrMode = 'live' | 'record' | 'cassette';
export class OcrCassetteMissing extends Error {}

export interface SidecarLine {
  text: string;
  bbox: [number, number, number, number] | number[];
  conf: number;
}
export interface SidecarResponse {
  engine: string;
  engine_version?: string;
  width: number;
  height: number;
  /** Clockwise degrees the engine rotated the image by before reading it (0/90/180/270). */
  rotated: number;
  ms: number;
  lines: SidecarLine[];
}

type Geometry = Pick<PreprocessResult, 'oriented' | 'scaled' | 'deskewDegrees' | 'width' | 'height' | 'steps'>;
interface Recording {
  /** Which reading was kept (best-of mode): the cleaned page or the page as it arrived, and the mean word confidence of each. */
  chose?: { path: 'cleaned' | 'raw'; cleaned: number; raw: number };
  engine: string;
  preprocess: Geometry;
  response: SidecarResponse;
}

export interface ImageOcrOptions {
  /** Short engine id, part of the cassette key and of LayoutDoc.provider, e.g. "paddle-server". */
  engine: string;
  /** Sidecar endpoint, e.g. http://localhost:8702/ocr?model=server. Not needed in cassette mode. */
  url: string | null;
  mode: OcrMode;
  cassetteDir: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** How an image is cleaned before it is sent. false: sent as it is (used only to measure what cleaning is worth). Default: the standard clean-up. */
  preprocess?: PreprocessOptions | false;
  /** One photo of two facing pages, or a multi-page TIFF, becomes one page per sheet before reading. Off unless asked. */
  splitPages?: boolean;
  /**
   * Read each page BOTH ways (cleaned, and as it arrived) and keep the reading with the higher mean word confidence. OCR here is local and free, so the
   * clean-up can never leave a page worse off than no clean-up as far as the engine can tell. Ties keep the page as it arrived. Default on whenever the
   * clean-up is on; `OCR_PATH_LOG=<file>` writes one line per page saying which reading won.
   */
  bestOf?: boolean;
}

export class ImageOcr implements OcrProvider {
  readonly id: string;

  constructor(private readonly opts: ImageOcrOptions) {
    this.id = `image-ocr:${opts.engine}`;
    if (opts.mode !== 'live') fs.mkdirSync(opts.cassetteDir, { recursive: true });
  }

  static handles(mimeType: string): boolean {
    return mimeType === 'image/png' || mimeType === 'image/jpeg' || mimeType === 'image/tiff' || mimeType === 'application/pdf';
  }

  async pageCount(bytes: Uint8Array, mimeType: string): Promise<number> {
    return mimeType === 'application/pdf' ? (await rasterisePdf(bytes, { countOnly: true })).length : 1;
  }

  async extract(bytes: Uint8Array, mimeType: string, opts: { languages: Array<'en' | 'ar'> }): Promise<LayoutDoc> {
    const timings = { cleanupMs: 0, ocrMs: 0 };
    const t0 = performance.now();
    const images = mimeType === 'application/pdf' ? (await rasterisePdf(bytes)).map((p) => p.png) : this.opts.splitPages ? await splitPages(bytes) : [bytes];
    timings.cleanupMs += performance.now() - t0;
    const pages: LayoutDoc['pages'] = [];
    let seq = 0;
    const noisyPages: number[] = [];
    for (let i = 0; i < images.length; i++) {
      const rec = await this.read(images[i]!, opts.languages, timings);
      if (rec.preprocess.steps?.includes('denoise')) noisyPages.push(i + 1);
      const blocks = toBlocks(rec, i + 1, () => `b${++seq}`);
      pages.push({ page: i + 1, width: rec.preprocess.oriented.width, height: rec.preprocess.oriented.height, blocks });
    }
    const chars = pages.reduce((n, p) => n + p.blocks.reduce((m, b) => m + b.text.length, 0), 0);
    return { source: 'ocr', provider: this.id, pageCount: pages.length, pages, needsOcr: chars < 20 * Math.max(1, pages.length), timings, ...(noisyPages.length ? { noisyPages } : {}) };
  }

  private async read(image: Uint8Array, languages: Array<'en' | 'ar'>, timings: NonNullable<LayoutDoc['timings']>): Promise<Recording> {
    const key = createHash('sha256')
      .update(['ocr', this.opts.engine, PREPROCESS_VERSION, createHash('sha256').update(image).digest('hex')].join('␞'))
      .digest('hex')
      .slice(0, 32);
    const file = path.join(this.opts.cassetteDir, `${key}.json`);
    if (this.opts.mode === 'cassette') {
      if (!fs.existsSync(file)) {
        throw new OcrCassetteMissing(`no recorded OCR response for ${this.opts.engine} (${key}); start the OCR sidecar and run with OCR_MODE=record`);
      }
      return JSON.parse(fs.readFileSync(file, 'utf8')) as Recording;
    }
    if (!this.opts.url) throw new Error('OCR sidecar URL not configured (OCR_URL)');
    const call = async (pre: Awaited<ReturnType<typeof preprocessImage>>) => {
      const tOcr = performance.now();
      const url = new URL(this.opts.url!);
      url.searchParams.set('lang', languages.join(','));
      // The sidecar can drop a connection when it is busy (it restarts when memory runs out): try again twice before giving up.
      let res: Response | undefined;
      for (let attempt = 0; ; attempt++) {
        try { res = await (this.opts.fetch ?? fetch)(url, { method: 'POST', body: pre.bytes, headers: { 'content-type': 'image/png' }, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 300_000) }); break; }
        catch (e) { if (attempt >= 2) throw e; await new Promise((r) => setTimeout(r, 3000 * (attempt + 1))); }
      }
      const body = (await res.json()) as SidecarResponse & { error?: string };
      timings.ocrMs += performance.now() - tOcr;
      if (!res.ok) throw new Error(`OCR sidecar ${this.opts.engine}: ${body.error ?? `HTTP ${res.status}`}`);
      return body;
    };
    const tPre = performance.now();
    const cleaned = this.opts.preprocess === false ? await asIs(image) : await preprocessImage(image, this.opts.preprocess ?? {});
    timings.cleanupMs += performance.now() - tPre;
    let pre = cleaned;
    let body = await call(cleaned);
    let chose: Recording['chose'];
    if (this.opts.preprocess !== false && this.opts.bestOf !== false) {
      const raw = await asIs(image);
      const rawBody = await call(raw);
      const c = meanConfidence(body), r = meanConfidence(rawBody);
      chose = { path: c > r ? 'cleaned' : 'raw', cleaned: round3(c), raw: round3(r) };
      if (chose.path === 'raw') { pre = raw; body = rawBody; }
      if (process.env.OCR_PATH_LOG) fs.appendFileSync(process.env.OCR_PATH_LOG, `${JSON.stringify({ key, ...chose, steps: cleaned.steps })}\n`);
    }
    const { bytes: _bytes, ...geometry } = pre;
    const rec: Recording = { ...(chose ? { chose } : {}), engine: this.opts.engine, preprocess: geometry, response: body };
    if (this.opts.mode === 'record') fs.writeFileSync(file, JSON.stringify(rec, null, 1));
    return rec;
  }
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
/** Mean confidence of the words read, each line counted by its number of words. A page with no words scores 0. */
export function meanConfidence(r: Pick<SidecarResponse, 'lines'>): number {
  let sum = 0, n = 0;
  for (const l of r.lines) { const w = l.text.trim().split(/\s+/).filter(Boolean).length; sum += l.conf * w; n += w; }
  return n ? sum / n : 0;
}

/** No clean-up at all: the picture as it arrived (decoded to PNG so the engine can take it). For measuring only. */
async function asIs(image: Uint8Array): Promise<Awaited<ReturnType<typeof preprocessImage>>> {
  const sharp = (await import('sharp')).default;
  const png = await sharp(image, { failOn: 'none' }).png().toBuffer();
  const m = await sharp(png).metadata();
  return { bytes: new Uint8Array(png), width: m.width!, height: m.height!, oriented: { width: m.width!, height: m.height! }, scaled: { width: m.width!, height: m.height! }, deskewDegrees: 0, steps: ['none'] };
}

// ── geometry ─────────────────────────────────────────────────────────────

type Pt = [number, number];

/** Point in an image of size w×h after rotating that image clockwise by r ∈ {0,90,180,270}. */
export function rotateCw([x, y]: Pt, w: number, h: number, r: number): Pt {
  switch (((r % 360) + 360) % 360) {
    case 90: return [h - y, x];
    case 180: return [w - x, h - y];
    case 270: return [y, w - x];
    default: return [x, y];
  }
}

/**
 * Maps a point in the image the engine read back to the EXIF-oriented original: undo the
 * engine's quarter-turn, undo deskew (rotation about the centre of an expanded canvas), undo the
 * resize.
 */
export function toOriginal(p: Pt, g: Geometry, engineRotated: number, engineW: number, engineH: number): Pt {
  // 1. engine quarter-turn: the engine's image is the deskewed image (g.width×g.height) rotated by r
  const r = ((engineRotated % 360) + 360) % 360;
  const [x2, y2] = r ? rotateCw(p, engineW, engineH, 360 - r) : p;
  // 2. deskew: sharp rotates clockwise about the centre and expands the canvas
  const t = (-g.deskewDegrees * Math.PI) / 180;
  const cx = x2 - g.width / 2;
  const cy = y2 - g.height / 2;
  const x1 = cx * Math.cos(t) - cy * Math.sin(t) + g.scaled.width / 2;
  const y1 = cx * Math.sin(t) + cy * Math.cos(t) + g.scaled.height / 2;
  // 3. resize
  return [(x1 * g.oriented.width) / g.scaled.width, (y1 * g.oriented.height) / g.scaled.height];
}

export function lineBBox(rec: Recording, bbox: number[]): BBox {
  const { preprocess: g, response: r } = rec;
  const [x0, y0, x1, y1] = bbox as [number, number, number, number];
  const corners = ([[x0, y0], [x1, y0], [x0, y1], [x1, y1]] as Pt[]).map((c) => toOriginal(c, g, r.rotated, r.width, r.height));
  const xs = corners.map((c) => c[0] / g.oriented.width);
  const ys = corners.map((c) => c[1] / g.oriented.height);
  return { x0: clamp(Math.min(...xs)), y0: clamp(Math.min(...ys)), x1: clamp(Math.max(...xs)), y1: clamp(Math.max(...ys)) };
}

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const LATIN = /[A-Za-z]/g;

function toBlocks(rec: Recording, page: number, nextId: () => string): LayoutBlock[] {
  const lines = rec.response.lines
    .map((l) => ({ text: l.text.replace(/\s+/g, ' ').trim(), bbox: lineBBox(rec, l.bbox), conf: l.conf }))
    .filter((l) => l.text);
  // reading order: rows by vertical centre (tolerance half the median line height), then x
  const heights = lines.map((l) => l.bbox.y1 - l.bbox.y0).sort((a, b) => a - b);
  const tol = (heights[Math.floor(heights.length / 2)] ?? 0.01) / 2;
  lines.sort((a, b) => (a.bbox.y0 + a.bbox.y1) / 2 - (b.bbox.y0 + b.bbox.y1) / 2);
  const out: LayoutBlock[] = [];
  let line = -1;
  let rowY = Number.NEGATIVE_INFINITY;
  const rows: Array<typeof lines> = [];
  for (const l of lines) {
    const cy = (l.bbox.y0 + l.bbox.y1) / 2;
    if (cy - rowY > tol) {
      rows.push([]);
      rowY = cy;
    }
    rows[rows.length - 1]!.push(l);
  }
  for (const row of rows) {
    line++;
    const rtlRow = row.some((l) => isRtl(l.text));
    row.sort((a, b) => (rtlRow ? b.bbox.x0 - a.bbox.x0 : a.bbox.x0 - b.bbox.x0));
    for (const l of row) {
      out.push({ id: nextId(), page, text: l.text, bbox: l.bbox, dir: isRtl(l.text) ? 'rtl' : 'ltr', line, conf: Math.round(l.conf * 1000) / 1000 });
    }
  }
  return out;
}

function isRtl(s: string): boolean {
  return (s.match(ARABIC)?.length ?? 0) > (s.match(LATIN)?.length ?? 0);
}

function clamp(v: number): number {
  return Math.max(0, Math.min(1, Math.round(v * 10000) / 10000));
}
