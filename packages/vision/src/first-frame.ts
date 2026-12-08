import { canvasModule } from '@spot/filetext';
import type { JsonTaskImage } from '@spot/kernel';

/**
 * A GIF or WebP can hold several frames; the local reading reads one picture, so the model must be sent that same picture (W3 review, round 4.1): the FIRST frame is decoded here and re-encoded as a
 * PNG, and only that frame is read and sent. Throws when the image cannot be decoded (the file is then "not read").
 */
export async function firstFrame(bytes: Uint8Array): Promise<JsonTaskImage> {
  const { loadImage, createCanvas } = canvasModule();
  const img = await loadImage(Buffer.from(bytes));
  if (!img.width || !img.height) throw new Error('the image has no pixels');
  const c = createCanvas(img.width, img.height);
  c.getContext('2d').drawImage(img, 0, 0);
  return { mediaType: 'image/png', data: new Uint8Array(await c.encode('png')) };
}
