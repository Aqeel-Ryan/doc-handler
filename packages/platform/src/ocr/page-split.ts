import sharp from 'sharp';

/**
 * One image can hold several pages: a multi-page TIFF (a scanner's output), or one photo of two facing pages (a spread) with a gutter down the
 * middle. Each sheet is read on its own, so a line never runs across the gutter and page numbers in the results are right. A single page, even a
 * wide one, comes back as it is: a spread is only split when a clear blank gutter sits near the middle with writing on both sides.
 */
export async function splitPages(input: Uint8Array): Promise<Uint8Array[]> {
  const meta = await sharp(input, { failOn: 'none' }).metadata();
  if ((meta.pages ?? 1) > 1) {
    const out: Uint8Array[] = [];
    for (let i = 0; i < meta.pages!; i++) out.push(new Uint8Array(await sharp(input, { page: i, failOn: 'none' }).rotate().png().toBuffer()));
    return out;
  }
  const oriented = await sharp(input, { failOn: 'none' }).rotate().png().toBuffer();
  const m = await sharp(oriented).metadata();
  const w = m.width!, h = m.height!;
  if (w / h < 1.25) return [input]; // portrait or square: one page
  const g = await sharp(oriented).grayscale().resize({ width: 1000, fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  const W = g.info.width, H = g.info.height;
  const ink = new Float64Array(W);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (g.data[y * W + x]! < 110) ink[x]!++;
  const cut = gutter(ink, H);
  if (cut === null) return [input];
  const x = Math.round((cut / W) * w);
  const left = await sharp(oriented).extract({ left: 0, top: 0, width: x, height: h }).png().toBuffer();
  const right = await sharp(oriented).extract({ left: x, top: 0, width: w - x, height: h }).png().toBuffer();
  return [new Uint8Array(left), new Uint8Array(right)];
}

/**
 * The column to cut at, or null. A gutter is a run of near-empty columns at least 1.5% of the width, wholly inside the middle 30% to 70%, with
 * clearly more writing on both sides of it than inside it.
 */
export function gutter(ink: Float64Array, height: number): number | null {
  const W = ink.length;
  const empty = (x: number) => ink[x]! <= height * 0.002;
  let best: [number, number] | null = null;
  for (let x = Math.floor(W * 0.3); x < Math.ceil(W * 0.7); ) {
    if (!empty(x)) { x++; continue; }
    let e = x;
    while (e < Math.ceil(W * 0.7) && empty(e)) e++;
    if (e - x >= Math.max(6, W * 0.015) && (!best || e - x > best[1] - best[0])) best = [x, e];
    x = e;
  }
  if (!best) return null;
  const side = (a: number, b: number) => { let s = 0; for (let x = a; x < b; x++) s += ink[x]!; return s / Math.max(1, b - a); };
  const l = side(0, best[0]), r = side(best[1], W);
  if (l < height * 0.01 || r < height * 0.01) return null; // writing on only one side: a margin, not a spread
  return Math.round((best[0] + best[1]) / 2);
}
