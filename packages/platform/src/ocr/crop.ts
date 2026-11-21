import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { BBox, ObjectStore } from '@marsa/kernel';
import { ObjectMissing } from '../storage/s3.ts';
import { HIRES_LONG_SIDE, rasterisePdf } from './pdf-raster.ts';

/**
 * The reading-check picture (CORR5, gate G1): a crop of one printed value's region on its page, small enough for a
 * WhatsApp header image. The card's text says what to check; the picture lets the person answer from the phone.
 *
 * The crop is the value's own line plus a little: the vertical margin stays small so the line above or below (often a
 * price on an invoice) is not caught. Which fields and documents may have a picture at all is decided in the agent
 * (rule 6, an allowlist); this file only crops.
 */

/** WhatsApp's limit for an image header. */
export const CROP_MAX_BYTES = 5 * 1024 * 1024;
/** Wider than this is scaled down: a phone screen needs no more. */
const MAX_WIDTH = 1600;

export interface CropOptions {
  /** Horizontal margin, as a share of the page width (default 0.02). */
  padX?: number;
  /** Vertical margin, as a share of the value's own height, capped at 0.6% of the page height (default 0.15). */
  padY?: number;
  /** Cap on the vertical margin, as a share of the page height (default 0.006; the vision escalation asks for more context). */
  maxPadY?: number;
}

export interface CropResult { png: Uint8Array; width: number; height: number; /** The crop's box on the page, in pixels. */ box: { left: number; top: number; width: number; height: number } }

const isPdf = (mimeType: string | null) => mimeType === 'application/pdf';
const isImage = (mimeType: string | null) => !!mimeType && /^image\/(png|jpe?g|webp|tiff|gif)$/.test(mimeType);

/** The pixel box of a normalised bbox on a width x height page, with the margins, kept on the page. */
export function cropBox(bbox: BBox, width: number, height: number, opts: CropOptions = {}) {
  const x0 = Math.min(bbox.x0, bbox.x1), x1 = Math.max(bbox.x0, bbox.x1), y0 = Math.min(bbox.y0, bbox.y1), y1 = Math.max(bbox.y0, bbox.y1);
  const padX = Math.round((opts.padX ?? 0.02) * width);
  const ownHeight = (y1 - y0) * height;
  const padY = Math.min(Math.round((opts.padY ?? 0.15) * ownHeight), Math.round((opts.maxPadY ?? 0.006) * height));
  const left = Math.max(0, Math.floor(x0 * width) - padX);
  const top = Math.max(0, Math.floor(y0 * height) - padY);
  const right = Math.min(width, Math.ceil(x1 * width) + padX);
  const bottom = Math.min(height, Math.ceil(y1 * height) + padY);
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

const validBbox = (b: BBox | null | undefined): b is BBox =>
  !!b && [b.x0, b.y0, b.x1, b.y1].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1) && b.x1 !== b.x0 && b.y1 !== b.y0;

/**
 * Renders the page (rasterisePdf for a PDF, the image itself for a photo, turned upright by its EXIF orientation) and
 * returns a PNG of the field's bbox with a small margin, under CROP_MAX_BYTES. Null when there is nothing to crop: no
 * valid bbox, no such page, or a file that is neither a PDF nor an image.
 */
export async function cropRegion(bytes: Uint8Array, mimeType: string | null, page: number | null, bbox: BBox | null, opts: CropOptions = {}): Promise<CropResult | null> {
  if (!validBbox(bbox)) return null;
  let pageImage: Buffer;
  if (isPdf(mimeType)) {
    const pages = await rasterisePdf(bytes);
    const p = pages.find((x) => x.page === (page ?? 1));
    if (!p) return null;
    pageImage = Buffer.from(p.png);
  } else if (isImage(mimeType)) {
    if ((page ?? 1) !== 1) return null;
    pageImage = await sharp(Buffer.from(bytes)).rotate().png().toBuffer();
  } else {
    return null;
  }
  const meta = await sharp(pageImage).metadata();
  if (!meta.width || !meta.height) return null;
  const box = cropBox(bbox, meta.width, meta.height, opts);
  if (box.width < 2 || box.height < 2) return null;

  let width = Math.min(box.width, MAX_WIDTH);
  for (;;) {
    const out = await sharp(pageImage).extract(box).resize({ width, withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true });
    if (out.data.length <= CROP_MAX_BYTES || width <= 64) {
      if (out.data.length > CROP_MAX_BYTES) return null;
      return { png: new Uint8Array(out.data), width: out.info.width, height: out.info.height, box };
    }
    width = Math.floor(width * 0.7);
  }
}

/** Where a crop is stored: under the tenant and the document version, so a purge by version can find it. */
export function cropKey(i: { tenantId: string; versionId: string; fieldId: string; page: number | null; bbox: BBox }): string {
  const h = createHash('sha256').update(JSON.stringify([i.page ?? 1, i.bbox.x0, i.bbox.y0, i.bbox.x1, i.bbox.y1])).digest('hex').slice(0, 16);
  return `tenants/${i.tenantId}/card-images/${i.versionId}-${i.fieldId}-${h}.png`;
}

export interface CropSource {
  tenantId: string;
  /** The document version the field was read from, and its stored file. */
  versionId: string; sourceKey: string; sourceVersionId: string | null; mimeType: string | null;
  fieldId: string; page: number | null; bbox: BBox;
}

/**
 * A port for the crop, backed by the object store: the crop is made once and kept at
 * a fixed key, so raising the same card again reuses it without rendering the page.
 */
export function storedCrops(store: ObjectStore) {
  return {
    async crop(s: CropSource): Promise<{ objectKey: string; mimeType: 'image/png' } | null> {
      if (!validBbox(s.bbox)) return null;
      const objectKey = cropKey(s);
      try {
        await store.get(objectKey);
        return { objectKey, mimeType: 'image/png' };
      } catch (e) {
        if (!(e instanceof ObjectMissing)) throw e;
      }
      const c = await cropRegion(await store.get(s.sourceKey, s.sourceVersionId), s.mimeType, s.page, s.bbox);
      if (!c) return null;
      await store.put(objectKey, c.png, 'image/png');
      return { objectKey, mimeType: 'image/png' };
    },
  };
}

export interface VisionRegion { id: string; page: number; bbox: BBox }
export interface VisionRender {
  /** The full page, scaled to the model's preferred size, for context. */
  pages: Map<number, { bytes: Uint8Array; mimeType: 'image/jpeg' }>;
  /** The region of each flagged field, cut from the page rendered at high resolution and enlarged when small, so the characters are legible. */
  crops: Map<string, { bytes: Uint8Array; mimeType: 'image/png' }>;
}
const CONTEXT_LONG_SIDE = 1568;
const CROP_MIN_WIDTH = 900;

/**
 * Page images for the vision escalation: the full pages (context) and one crop per region. A PDF is rendered once at HIRES_LONG_SIDE, an image
 * is turned upright by its EXIF orientation. A region with no valid bbox, or on a page that does not exist, has no crop (the model still gets the page).
 */
export async function renderForVision(bytes: Uint8Array, mimeType: string | null, pageNumbers: readonly number[], regions: readonly VisionRegion[]): Promise<VisionRender> {
  const full = new Map<number, Buffer>();
  if (isPdf(mimeType)) for (const p of await rasterisePdf(bytes, { longSide: HIRES_LONG_SIDE })) full.set(p.page, Buffer.from(p.png));
  else if (isImage(mimeType)) full.set(1, await sharp(Buffer.from(bytes), { failOn: 'none' }).rotate().png().toBuffer());
  const out: VisionRender = { pages: new Map(), crops: new Map() };
  for (const n of new Set(pageNumbers)) {
    const img = full.get(n);
    if (img) out.pages.set(n, { bytes: new Uint8Array(await sharp(img).resize({ width: CONTEXT_LONG_SIDE, height: CONTEXT_LONG_SIDE, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()), mimeType: 'image/jpeg' });
  }
  for (const r of regions) {
    const img = full.get(r.page);
    if (!img || !validBbox(r.bbox)) continue;
    const meta = await sharp(img).metadata();
    const box = cropBox(r.bbox, meta.width!, meta.height!, { padX: 0.03, padY: 0.6, maxPadY: 0.012 });
    if (box.width < 2 || box.height < 2) continue;
    const width = Math.min(MAX_WIDTH, Math.max(box.width, CROP_MIN_WIDTH));
    const png = await sharp(img).extract(box).resize({ width, kernel: 'lanczos3' }).png({ compressionLevel: 9 }).toBuffer();
    out.crops.set(r.id, { bytes: new Uint8Array(png), mimeType: 'image/png' });
  }
  return out;
}
