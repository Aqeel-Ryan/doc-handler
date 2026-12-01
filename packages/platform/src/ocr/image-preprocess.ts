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
  /** Even out uneven light (a shadow across the page, a lit corner) by dividing by the page's own slowly-changing background. Off unless asked. */
  flatten?: boolean;
  /** Smooth speckle. true: always; 'auto': only when the page measures noisy (noiseLevel); false: never. Off unless asked. */
  denoise?: boolean | 'auto';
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

// On by default since 19 Nov 2026 (docs/records/OCR-PREPROCESS-AB.md): on synthetic pages made worse on purpose the old clean-up lost values on speckle
// (69% and 76% of values read, against 100% with no clean-up at all) and flatten + automatic denoise read 100% everywhere. Not yet checked on real photos:
// the real-scan evaluation can reverse it (docs/END-CHECKLIST.md, section F2).
const DEFAULTS: Required<PreprocessOptions> = { maxSide: 2400, minSide: 1600, deskew: true, flatten: true, denoise: 'auto' };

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

  // Speckle first, judged on the file as it arrived (the same bytes `pnpm ocr:calibrate` measures; contrast stretching and scaling change the number): the light step below turns every pixel brighter than the local paper white, which hides the speckle
  // from any measure taken after it (that is how an earlier version of this order never smoothed anything). Then the light (a shadow would otherwise be
  // read as ink by the skew estimate), then the tilt.
  if (opt.denoise === true || (opt.denoise === 'auto' && (await noiseLevel(input)) > NOISY_ABOVE)) { buf = await sharp(buf).median(3).png().toBuffer(); steps.push('denoise'); }
  if (opt.flatten) { buf = Buffer.from(await flattenIllumination(buf)); steps.push('flatten'); }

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

/**
 * Divides each pixel by the local background (the page blurred so far that the text disappears), which removes a shadow or a lit corner and
 * leaves ink on white. Then stretches contrast again.
 */
export async function flattenIllumination(input: Uint8Array): Promise<Uint8Array> {
  const { data, info } = await sharp(input).grayscale().raw().toBuffer({ resolveWithObject: true });
  const sigma = Math.max(20, Math.round(Math.max(info.width, info.height) / 25));
  const bg = await sharp(input).grayscale().blur(sigma).raw().toBuffer();
  const out = Buffer.allocUnsafe(data.length);
  for (let i = 0; i < data.length; i++) out[i] = Math.min(255, Math.round((data[i]! * 255) / Math.max(bg[i]!, 1)));
  return new Uint8Array(await sharp(out, { raw: { width: info.width, height: info.height, channels: 1 } }).normalise().png().toBuffer());
}

/**
 * Pages measuring above this get the 'auto' smoothing. Calibrated on the synthetic pages by `pnpm ocr:calibrate` (docs/records/OCR-NOISE-CALIBRATION.md):
 * it sits above the noisiest page that needs no smoothing and below the quietest page that needs it (light speckle is read fully without smoothing; heavy speckle is not). NOT calibrated on real scans: the real-scan
 * evaluation can move it (docs/END-CHECKLIST.md, section F2).
 */
export const NOISY_ABOVE = 6;

/**
 * How speckled a page is, as an estimate of the noise on its blank paper, in grey levels. A central window of the page (up to 1200 px square) is cut into 16 px blocks; each block gets a
 * Laplacian noise estimate (Immerkaer: insensitive to edges and gradients), and the quietest quarter of the blocks is averaged. Text does not
 * count (blocks full of letters are loud and are left out), a shadow does not count (a gradient has no Laplacian), speckle does. A clean page scores near 0.
 */
export async function noiseLevel(input: Uint8Array): Promise<number> {
  // A central window at the page's own resolution, not a shrunken copy: shrinking averages speckle away and a big noisy photo would read as clean.
  const meta = await sharp(input).metadata();
  const w = Math.min(meta.width ?? 1200, 1200), h = Math.min(meta.height ?? 1200, 1200);
  const g = await sharp(input).grayscale().extract({ left: Math.floor(((meta.width ?? w) - w) / 2), top: Math.floor(((meta.height ?? h) - h) / 2), width: w, height: h }).raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = g.info;
  const d = g.data;
  const B = 16;
  const sigmas: number[] = [];
  for (let by = 0; by + B <= H; by += B) {
    for (let bx = 0; bx + B <= W; bx += B) {
      let sum = 0;
      for (let y = by + 1; y < by + B - 1; y++) {
        for (let x = bx + 1; x < bx + B - 1; x++) {
          const i = y * W + x;
          const lap = 4 * d[i]! - 2 * (d[i - 1]! + d[i + 1]! + d[i - W]! + d[i + W]!) + d[i - W - 1]! + d[i - W + 1]! + d[i + W - 1]! + d[i + W + 1]!;
          sum += Math.abs(lap);
        }
      }
      sigmas.push((sum * Math.sqrt(Math.PI / 2)) / (6 * (B - 2) * (B - 2)));
    }
  }
  if (!sigmas.length) return 0;
  sigmas.sort((a, b) => a - b);
  const q = sigmas.slice(0, Math.max(1, Math.floor(sigmas.length / 4)));
  return q.reduce((a, b) => a + b, 0) / q.length;
}
