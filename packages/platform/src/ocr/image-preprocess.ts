import sharp from 'sharp';

/**
 * Image clean-up before OCR (docs/archive/NEXT-OCR-AND-UI.md, decision 4). Phone photos and screenshots
 * arrive sideways, tilted, low-contrast or far larger than OCR needs; fixing that here moves
 * accuracy more than the engine choice does. Perspective correction is deliberately absent until
 * the bake-off shows it matters.
 */
export interface PreprocessOptions {
  /** Longest side after resizing. Oversized phone photos are scaled down to this. */
  maxSide?: number;
  /** Images whose longest side is below this are scaled up (small web screenshots). */
  minSide?: number;
  deskew?: boolean;
}

export interface PreprocessResult {
  bytes: Uint8Array; // PNG
  width: number;
  height: number;
  /** The input after EXIF orientation: the image a viewer displays, and what boxes map back to. */
  oriented: { width: number; height: number };
  /** After resizing, before deskew. */
  scaled: { width: number; height: number };
  /** Clockwise degrees applied by deskew (small, typically within ±10). */
  deskewDegrees: number;
  steps: string[];
}

const DEFAULTS: Required<PreprocessOptions> = { maxSide: 2400, minSide: 1600, deskew: true };

export async function preprocessImage(input: Uint8Array, options: PreprocessOptions = {}): Promise<PreprocessResult> {
  const opt = { ...DEFAULTS, ...options };
  const steps: string[] = ['exif-orient', 'grayscale', 'normalise'];
  // rotate() with no argument applies EXIF orientation; grayscale + normalise stretch contrast.
  let img = sharp(input, { failOn: 'none' }).rotate().grayscale().normalise();
  let buf = await img.png().toBuffer();
  let meta = await sharp(buf).metadata();
  const oriented = { width: meta.width!, height: meta.height! };

  const longest = Math.max(meta.width!, meta.height!);
  const target = longest > opt.maxSide ? opt.maxSide : longest < opt.minSide ? opt.minSide : longest;
  if (target !== longest) {
    const scale = target / longest;
    buf = await sharp(buf)
      .resize(Math.round(meta.width! * scale), Math.round(meta.height! * scale), { kernel: 'lanczos3' })
      .png()
      .toBuffer();
    steps.push(scale < 1 ? `downscale ${scale.toFixed(2)}` : `upscale ${scale.toFixed(2)}`);
    meta = await sharp(buf).metadata();
  }
  const scaled = { width: meta.width!, height: meta.height! };

  let deskewDegrees = 0;
  if (opt.deskew) {
    const est = await estimateSkew(buf);
    if (Math.abs(est) >= 0.3) {
      deskewDegrees = est;
      buf = await sharp(buf).rotate(deskewDegrees, { background: '#ffffff' }).png().toBuffer();
      steps.push(`deskew ${deskewDegrees.toFixed(1)}°`);
    }
  }
  img = sharp(buf);
  meta = await img.metadata();
  return { bytes: new Uint8Array(buf), width: meta.width!, height: meta.height!, oriented, scaled, deskewDegrees, steps };
}

/**
 * Skew estimate by projection profile: text lines are horizontal when the row sums of dark
 * pixels are most sharply peaked. Searches ±10° on a ~1000px thumbnail, coarse then fine.
 * Returns the clockwise rotation that levels the page.
 */
export async function estimateSkew(input: Uint8Array): Promise<number> {
  const { data, info } = await sharp(input)
    .grayscale()
    .resize({ width: 1000, height: 1000, fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (data[y * W + x]! < 110) {
        xs.push(x - W / 2);
        ys.push(y - H / 2);
      }
    }
  }
  if (xs.length < 500) return 0;
  const diag = Math.ceil(Math.hypot(W, H));
  const score = (deg: number): number => {
    const r = (deg * Math.PI) / 180;
    const s = Math.sin(r);
    const c = Math.cos(r);
    const hist = new Float64Array(diag + 2);
    // row of each dark pixel after rotating the page by `deg` clockwise
    for (let i = 0; i < xs.length; i++) hist[Math.round(xs[i]! * s + ys[i]! * c + diag / 2)]! += 1;
    let sum = 0;
    for (let i = 1; i < hist.length; i++) sum += (hist[i]! - hist[i - 1]!) ** 2;
    return sum;
  };
  let best = 0;
  let bestScore = score(0);
  for (let d = -10; d <= 10; d += 0.5) {
    const sc = score(d);
    if (sc > bestScore) [best, bestScore] = [d, sc];
  }
  const coarse = best;
  for (let d = coarse - 0.5; d <= coarse + 0.5; d += 0.1) {
    const sc = score(d);
    if (sc > bestScore) [best, bestScore] = [d, sc];
  }
  return Math.round(best * 10) / 10;
}
