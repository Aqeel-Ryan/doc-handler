import sharp from 'sharp';
import type { VisionImage } from '@marsa/kernel';
import { rasterisePdf } from '../ocr/pdf-raster.ts';

/**
 * Page images for the vision dual read: the original upload (EXIF-oriented, not the OCR-cleaned
 * copy, so the two reads stay independent), scaled to the model's preferred ≤1568 px long side.
 */
const LONG_SIDE = 1568;
const MAX_PAGES = 10;

export async function visionImages(bytes: Uint8Array, mimeType: string): Promise<VisionImage[]> {
  const pages = mimeType === 'application/pdf' ? (await rasterisePdf(bytes)).slice(0, MAX_PAGES).map((p) => p.png) : [bytes];
  return Promise.all(pages.map(async (p) => ({
    bytes: new Uint8Array(await sharp(p, { failOn: 'none' }).rotate()
      .resize({ width: LONG_SIDE, height: LONG_SIDE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 }).toBuffer()),
    mimeType: 'image/jpeg' as const,
  })));
}
