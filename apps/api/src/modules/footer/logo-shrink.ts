import sharp, { type Metadata, type PngOptions } from 'sharp';
import { LOGO_MAX_BYTES, LOGO_MAX_HEIGHT, LOGO_MAX_WIDTH, LogoError } from '@spot/mail';

/**
 * THE LOGO UPLOAD (owner's answer 13, 5 Dec 2026): a picture of up to 5 MB is accepted and shrunk to fit 600 x 200 pixels and 150 KB, and RE-ENCODED, so every byte of metadata (EXIF, GPS, colour profile,
 * text chunks, a trailing payload) is gone: the stored file is what the encoder wrote, not what was uploaded.
 *
 * LIBRARY: sharp (libvips). Why: it is the one image library already in the workspace's lockfile (Next.js uses it), it decodes in a native sandboxed library with explicit pixel limits (`limitInputPixels`),
 * it re-encodes rather than copying chunks, and it runs in one call with no shell or temporary file. The alternatives were @napi-rs/canvas (a drawing library: it keeps no ICC handling and has no pixel
 * limit on decode) and writing a PNG/JPEG encoder by hand (a place for bugs). A picture sharp cannot decode, or that is not a PNG, JPEG, WebP or GIF by its own bytes, is refused; an SVG is never decoded.
 */
export const LOGO_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
const FORMATS = new Set(['png', 'jpeg', 'webp', 'gif']);
const MAX_INPUT_PIXELS = 40_000_000;   // a 5 MB file can hold a very large, very flat picture: refuse the decompression bomb before decoding

export async function shrinkLogo(input: Uint8Array): Promise<Uint8Array> {
  if (!input.length) throw new LogoError('empty', 'The picture is empty.');
  if (input.length > LOGO_UPLOAD_MAX_BYTES) throw new LogoError('too_big', 'The picture is larger than 5 MB.');
  let meta: Metadata;
  try { meta = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).metadata(); } catch { throw new LogoError('bad_image', 'The picture could not be read.'); }
  if (!meta.format || !FORMATS.has(meta.format)) throw new LogoError('type', 'Only a PNG, JPEG, WebP or GIF picture can be used.');
  const base = () => sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', pages: 1 }).rotate()   // .rotate() applies the EXIF turn, then no metadata is written back
    .resize({ width: LOGO_MAX_WIDTH, height: LOGO_MAX_HEIGHT, fit: 'inside', withoutEnlargement: true });
  try {
    if (meta.hasAlpha || meta.format === 'png' || meta.format === 'gif') {
      // transparency or a PNG/GIF source (flat colours, text): PNG, reduced to a palette if it is too big, then made smaller in steps
      for (const scale of [1, 0.85, 0.7, 0.55, 0.4]) {
        const w = Math.max(16, Math.round(LOGO_MAX_WIDTH * scale)), h = Math.max(8, Math.round(LOGO_MAX_HEIGHT * scale));
        for (const o of [{ compressionLevel: 9 }, { compressionLevel: 9, palette: true, colours: 128 }, { compressionLevel: 9, palette: true, colours: 48 }] as PngOptions[]) {
          const out = await base().resize({ width: w, height: h, fit: 'inside', withoutEnlargement: true }).png(o).toBuffer();
          if (out.length <= LOGO_MAX_BYTES) return new Uint8Array(out);
        }
      }
    } else {
      for (const scale of [1, 0.85, 0.7, 0.55, 0.4]) {
        const w = Math.max(16, Math.round(LOGO_MAX_WIDTH * scale)), h = Math.max(8, Math.round(LOGO_MAX_HEIGHT * scale));
        for (const q of [86, 72, 58, 44]) {
          const out = await base().resize({ width: w, height: h, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true }).toBuffer();
          if (out.length <= LOGO_MAX_BYTES) return new Uint8Array(out);
        }
      }
    }
  } catch { throw new LogoError('bad_image', 'The picture could not be read.'); }
  throw new LogoError('too_big', 'The picture could not be made small enough.');
}
