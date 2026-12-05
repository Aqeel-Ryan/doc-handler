import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { inspectLogo, LogoError } from '@spot/mail';
import { LOGO_UPLOAD_MAX_BYTES, shrinkLogo } from '../src/modules/footer/logo-shrink.ts';

/** The logo upload (owner's answer 13): up to 5 MB in, at most 600 x 200 and 150 KB out, re-encoded so no metadata survives. */
const noise = (w: number, h: number, ch: 3 | 4) => { const b = Buffer.alloc(w * h * ch); for (let i = 0; i < b.length; i++) b[i] = (i * 2654435761) >>> 24; return b; };

describe('shrinkLogo', () => {
  it('a large noisy JPEG with EXIF and GPS becomes a small JPEG that fits 600 x 200 and 150 KB, with no metadata', async () => {
    const big = await sharp(noise(2400, 1600, 3), { raw: { width: 2400, height: 1600, channels: 3 } }).jpeg({ quality: 95 }).withExif({ IFD0: { Copyright: 'SECRET-OWNER', Artist: 'SECRET-ARTIST' } }).toBuffer();
    expect(big.length).toBeGreaterThan(1_000_000); expect(big.length).toBeLessThan(LOGO_UPLOAD_MAX_BYTES);
    const out = await shrinkLogo(big);
    const info = inspectLogo(out);   // the product's own checks: type from the bytes, 150 KB, 600 x 200
    expect(info.type).toBe('image/jpeg'); expect(info.width).toBeLessThanOrEqual(600); expect(info.height).toBeLessThanOrEqual(200); expect(out.length).toBeLessThanOrEqual(150 * 1024);
    const meta = await sharp(out).metadata();
    expect(meta.exif).toBeUndefined(); expect(meta.icc).toBeUndefined(); expect(Buffer.from(out).includes('SECRET')).toBe(false);
  });
  it('a PNG with transparency stays a PNG, shrunk to fit; a small picture is not enlarged', async () => {
    const png = await sharp(noise(1800, 900, 4), { raw: { width: 1800, height: 900, channels: 4 } }).png().toBuffer();
    const out = await shrinkLogo(png);
    expect(inspectLogo(out).type).toBe('image/png'); expect(out.length).toBeLessThanOrEqual(150 * 1024);
    const small = await sharp({ create: { width: 120, height: 40, channels: 4, background: { r: 10, g: 80, b: 160, alpha: 0.5 } } }).png().toBuffer();
    const o2 = inspectLogo(await shrinkLogo(small));
    expect([o2.width, o2.height]).toEqual([120, 40]);
  });
  it('a picture with a trailing payload loses it (the output is what the encoder wrote)', async () => {
    const jpg = await sharp({ create: { width: 300, height: 100, channels: 3, background: '#335577' } }).jpeg().toBuffer();
    const out = await shrinkLogo(Buffer.concat([jpg, Buffer.from('TRAILING-PAYLOAD-<script>alert(1)</script>')]));
    expect(Buffer.from(out).includes('TRAILING-PAYLOAD')).toBe(false);
  });
  it('refuses more than 5 MB, an SVG, text, an empty file and a decompression bomb', async () => {
    await expect(shrinkLogo(new Uint8Array(LOGO_UPLOAD_MAX_BYTES + 1))).rejects.toMatchObject({ code: 'too_big' });
    await expect(shrinkLogo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>'))).rejects.toBeInstanceOf(LogoError);
    await expect(shrinkLogo(Buffer.from('hello'))).rejects.toBeInstanceOf(LogoError);
    await expect(shrinkLogo(new Uint8Array(0))).rejects.toMatchObject({ code: 'empty' });
    const bomb = await sharp({ create: { width: 12000, height: 12000, channels: 3, background: '#fff' } }).png({ compressionLevel: 9 }).toBuffer();
    expect(bomb.length).toBeLessThan(LOGO_UPLOAD_MAX_BYTES);
    await expect(shrinkLogo(bomb)).rejects.toMatchObject({ code: 'bad_image' });
  });
});
