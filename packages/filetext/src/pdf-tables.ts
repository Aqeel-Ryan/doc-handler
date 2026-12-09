import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * TABLES IN TEXT PDFs, rebuilt from where the text is printed (round 5.1, decision 70: a text PDF goes to the model as text, never as an image). The plain text of a PDF (pdf.ts, pdf-pages.ts) gives
 * each printed line with its pieces joined by three spaces: a figure's column is then only its order on the line, which a missing cell, a merged cell or a two-level header breaks, and a value
 * written once for several rows (a merged cell) stands on one line only. Here each line of a table that holds figures is written with its row's names and every figure tied to its column's header:
 *   "Shanghai | Jebel Ali | Ocean freight (USD) / 20GP: 1,150 | Ocean freight (USD) / 40GP: 1,850 | Valid to: 31/12/2026"
 * Rules (positions in PDF points, from pdf.js's text layer only; no drawing, no rendering, no OCR):
 *   - a FIGURE CELL is a piece that is a number (digits with , . / - : and an optional currency word or sign, a footnote mark), or a filler a sheet writes in a figure's place (N/A, on request, incl.);
 *   - a DATA LINE is a line holding at least one figure cell that is not the first piece of a sentence (a line whose pieces are long sentences is prose, printed as it is);
 *   - the HEADER of a figure: going up from its line, the nearest pieces that are not figures and lie over the figure's column (their span covers its middle; a turned header: its middle within
 *     half the column's width), up to three levels, the higher ones joined first ("Ocean freight (USD) / 20GP"); the search stops at a gap of more than four lines or at prose, and a table
 *     continued on the next page with no header of its own takes the previous page's;
 *   - the ROW NAMES: the pieces left of the line's first figure; a name column with no piece on this line (a merged cell, printed once in the middle of its rows) takes the nearest piece of that
 *     column in the same table, above on a tie;
 *   - every other line is printed as before.
 * No network, no filesystem writes.
 */
const require = createRequire(import.meta.url);
const pdfjsRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));

/** What the rebuild noticed about a page (round 5.1b): the facts the confidence rule (pdf-plan.ts) is made of. Counts only. */
export interface TableDiag { rows: number; turned: boolean; headerless: number; fromPrev: number; ties: number; unfilled: number; dupHeaders: number }
let DIAG: TableDiag | null = null;

export interface Piece { text: string; x0: number; x1: number; y: number; h: number; turned: boolean; /** the highest point of the text (a turned header runs upward from its line) */ top: number }
const LINE_TOLERANCE = 2.5;
const FILLER = /^(n\/?a|on request|incl\.?|included|tbc|tba|-|–|—)$/i;
const MARK = /[*¹²³⁴⁵⁶⁷⁸⁹⁰†‡]+$|\s*\([a-z]\)$/;
const NUMBERISH = /^(?:[A-Z]{3}\s*|[$€£¥]\s*)?[+-]?\d[\d.,/:\s-]*\d?(?:\s*[A-Z]{3})?(?:\s*%)?$/;
/** A piece that stands in a figure's place: a number (with a currency, a sign, a footnote mark) or a filler. */
export const isFigureCell = (t: string): boolean => { const s = t.replace(MARK, '').trim(); return NUMBERISH.test(s) || FILLER.test(s); };
const isProse = (p: Piece): boolean => p.text.split(/\s+/).length >= 6;

async function open(bytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: path.join(pdfjsRoot, 'standard_fonts') + path.sep, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 } as Parameters<typeof pdfjs.getDocument>[0]);
  return { task, doc: await task.promise };
}

/** Every page's pieces of text with their place (lines top to bottom, left to right). */
export async function pdfPieces(bytes: Uint8Array, maxPages: number): Promise<Piece[][]> {
  const { task, doc } = await open(bytes);
  try {
    const pages: Piece[][] = [];
    for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const out: Piece[] = [];
      for (const it of tc.items) {
        if (!('str' in it)) continue;
        const text = it.str.replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const t = it.transform as number[];
        const turned = Math.abs(t[1]!) > Math.abs(t[0]!);
        const h = Math.hypot(t[2]!, t[3]!) || 10;
        const w = it.width as number, len = Math.max(w, (it.height as number) || 0);
        out.push(turned ? { text, x0: t[4]! - h, x1: t[4]! + h * 0.2, y: t[5]!, h, turned, top: t[5]! + (t[1]! > 0 ? len : 0) } : { text, x0: t[4]!, x1: t[4]! + w, y: t[5]!, h, turned, top: t[5]! + h });
      }
      pages.push(out);
      page.cleanup();
    }
    return pages;
  } finally { await task.destroy(); }
}

/** Pieces into lines, as the plain text makes them (the same tolerance), each line left to right. */
export function linesOf(pieces: readonly Piece[]): Piece[][] {
  const s = [...pieces].sort((a, b) => (Math.abs(a.y - b.y) > LINE_TOLERANCE ? b.y - a.y : a.x0 - b.x0));
  const lines: Piece[][] = [];
  let lastY = Number.POSITIVE_INFINITY;
  for (const p of s) { if (Math.abs(p.y - lastY) > LINE_TOLERANCE) { lines.push([]); lastY = p.y; } lines.at(-1)!.push(p); }
  // words a sheet prints as separate pieces (spaced letters, a typewriter font) joined back into the phrase they are: a gap under half the letter height is a space
  return lines.map((l) => l.reduce<Piece[]>((acc, p) => {
    const last = acc.at(-1);
    if (last && !last.turned && !p.turned && p.x0 - last.x1 < p.h * 0.7 && p.x0 >= last.x1 - 1) acc[acc.length - 1] = { ...last, text: `${last.text} ${p.text}`, x1: p.x1, top: Math.max(last.top, p.top) };
    else acc.push(p);
    return acc;
  }, []));
}

const mid = (p: Piece) => (p.x0 + p.x1) / 2;
const overlap = (h: Piece, f: Piece) => (h.turned ? (Math.abs(mid(h) - mid(f)) <= Math.max(6, (f.x1 - f.x0) / 2 + 4) ? 1 : 0) : Math.min(h.x1, f.x1 + 2) - Math.max(h.x0, f.x0 - 2));
const over = (h: Piece, f: Piece) => overlap(h, f) > 0;
const isDataLine = (l: readonly Piece[]) => !l.some(isProse) && (l.some((p) => !FILLER.test(p.text) && isFigureCell(p.text)) || l.filter((p) => isFigureCell(p.text)).length >= 2);

/** The header pieces over a figure, highest first; [] when none is found. */
function headerOf(lines: readonly Piece[][], i: number, f: Piece, prev: readonly Piece[][] | null): string[] {
  const found: Piece[] = [];
  const walk = (ls: readonly Piece[][], from: number): void => {
    let lastY: number | null = null, leafAt = -1;
    for (let k = from - 1; k >= 0 && found.length < 3; k--) {
      const l = ls[k]!;
      if (l.some(isProse)) return;
      if (lastY !== null && l[0]!.y - lastY > f.h * 7) return;
      if (isDataLine(l) && !found.length) continue;   // a cell of another row in the same column, not a header
      let h = l.filter((p) => !isFigureCell(p.text) && over(p, f)).sort((x, y) => overlap(y, f) - overlap(x, f))[0];
      if (!h && found.length === 1) {
        // a group header (a cell spanning several columns, its text centred over them): each leaf of the lowest header line belongs to the nearest piece of this line, unless a header
        // between the two lines (a tall row header) stands between them; the group stands over its leaves (its middle within their span) and the figure's leaf is one of them
        const cands = l.filter((g) => !isFigureCell(g.text) && !g.turned);
        const bounding = ls.slice(k + 1, leafAt).flat();
        // several groups side by side: each is centred over its leaves, so from the left edge of the first (half way between the row headers on its left and the first leaf) each group
        // reaches as far right of its middle as it starts left of it, and the next starts there
        const sorted = [...cands].sort((x, y) => mid(x) - mid(y));
        const under = ls.slice(k + 1, from).filter((x) => !isDataLine(x)).flat().filter((x) => !isFigureCell(x.text));
        const edges = new Map<Piece, [number, number]>();
        if (sorted.length > 1) {
          const leftEnd = Math.max(-Infinity, ...bounding.filter((b) => b.x1 < mid(sorted[0]!)).map((b) => b.x1));
          const firstLeaf = Math.min(...under.filter((x) => x.x0 > leftEnd && !bounding.includes(x)).map((x) => x.x0));
          let L = Number.isFinite(leftEnd) && Number.isFinite(firstLeaf) ? (leftEnd + firstLeaf) / 2 : firstLeaf - 4;
          for (const g of sorted) { const R = 2 * mid(g) - L; edges.set(g, [L, R]); L = R; }
        }
        const nearest = (x: Piece) => (sorted.length > 1 ? sorted.find((g) => { const e = edges.get(g)!; return e[0] <= mid(x) && mid(x) < e[1]; }) ?? null
          : cands.reduce<Piece | null>((best, g) => (!best || Math.abs(mid(g) - mid(x)) < Math.abs(mid(best) - mid(x)) ? g : best), null));
        const blocked = (g: Piece, x: Piece) => bounding.some((b) => b.x0 > Math.min(mid(g), mid(x)) && b.x1 < Math.max(mid(g), mid(x)));
        h = cands.find((g) => {
          const leaves = ls[leafAt]!.filter((x) => nearest(x) === g && !blocked(g, x));
          // a header line between the leaf and the figure with pieces under this group: the group's leaves are those, and the found leaf is a tall cell beside them
          const lower = ls.slice(leafAt + 1, from).filter((x) => !isDataLine(x)).flat().filter((x) => !isFigureCell(x.text));
          if (lower.some((x) => nearest(x) === g && !blocked(g, x) && Math.abs(mid(x) - mid(g)) < Math.abs(mid(found[0]!) - mid(g)))) return false;
          return leaves.includes(found[0]!) && Math.min(...leaves.map((x) => x.x0)) - 2 <= mid(g) && mid(g) <= Math.max(...leaves.map((x) => x.x1)) + 2;
        });
      }
      if (h) { if (!found.length) leafAt = k; found.push(h); lastY = Math.max(...l.map((p) => p.top)); continue; }
      if (found.length && isDataLine(l)) return;
    }
  };
  walk(lines, i);
  if (!found.length && prev) { walk(prev, prev.length); if (found.length && DIAG && isFigureCell(f.text)) DIAG.fromPrev++; }
  return found.reverse().map((p) => p.text);
}

/**
 * A cell's text wrapped over two lines in a narrow column ("31-" over "Dec-26"): a piece ending in a hyphen joined with the piece right under it in the same column, the whole put on the line
 * between them when there is one (the row it belongs to: a wrapped cell is centred on its row), else on the lower line.
 */
export function joinWrapped(input: readonly Piece[][]): Piece[][] {
  const lines = input.map((l) => [...l]);
  for (let i = 0; i < lines.length; i++) for (const p of [...lines[i]!]) {
    if (!/[-–]$/.test(p.text) || p.turned) continue;
    for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
      const q = lines[j]!.find((x) => x.x0 < p.x1 + 2 && p.x0 < x.x1 + 2 && !x.turned);
      if (!q || p.y - q.y > p.h * 3.5) continue;
      const joined: Piece = { ...q, text: `${p.text}${q.text}`, x0: Math.min(p.x0, q.x0), x1: Math.max(p.x1, q.x1), top: p.top };
      lines[i] = lines[i]!.filter((x) => x !== p);
      lines[j] = lines[j]!.filter((x) => x !== q);
      const between = j - i === 2 ? i + 1 : j;
      const y = lines[between]![0]?.y ?? q.y;
      lines[between] = [...lines[between]!, { ...joined, y }].sort((a, b) => a.x0 - b.x0);
      break;
    }
  }
  return lines.filter((l) => l.length);
}

/** The text of a page with each data line's figures tied to their headers and its row names filled in (the rules above). `prev`: the previous page's lines (a continued table). */
function tableTextInternal(input: readonly Piece[][], prev: readonly Piece[][] | null = null): string {
  const lines = joinWrapped(input);
  const data = lines.map(isDataLine);
  // name columns: the pieces left of the first figure on data lines (and lone names between them), clustered by their left edge
  const names = (l: readonly Piece[]) => { const k = l.findIndex((p) => isFigureCell(p.text)); return (k < 0 ? l : l.slice(0, k)).filter((p) => !isProse(p)); };
  const blocks: Array<[number, number]> = [];
  for (let i = 0; i < lines.length; i++) {
    if (!data[i]) continue;
    let j = i;
    while (j + 1 < lines.length && (data[j + 1] || (lines[j + 1]!.every((p) => !isFigureCell(p.text) && !isProse(p)) && lines[j + 1]!.length <= 2 && j + 2 < lines.length && data[j + 2]))) j++;
    blocks.push([i, j]); i = j;
  }
  const out: string[] = [];
  const done = new Set<number>();
  for (const [a, b] of blocks) {
    // name columns: the name pieces whose spans overlap (a centred or right-aligned column keeps its span, not its left edge), merged, left to right
    const cols: Array<{ x0: number; x1: number }> = [];
    for (let k = a; k <= b; k++) for (const p of names(lines[k]!)) {
      const hit = cols.filter((c) => p.x0 < c.x1 && c.x0 < p.x1);
      const m = { x0: Math.min(p.x0, ...hit.map((c) => c.x0)), x1: Math.max(p.x1, ...hit.map((c) => c.x1)) };
      for (const c of hit) cols.splice(cols.indexOf(c), 1);
      cols.push(m);
    }
    cols.sort((x, y) => x.x0 - y.x0);
    const colOf = (p: Piece) => cols.findIndex((c) => p.x0 < c.x1 && c.x0 < p.x1);
    // the figure columns of the block (cells right of the names whose spans overlap, merged); when a figure has no header over it (a header printed left and a figure right in the same
    // column), the header line just above the block is read in order: its pieces right of the names, one per figure column, when the counts agree
    const nameEnd = Math.max(-Infinity, ...cols.map((c) => c.x1));
    const fcols: Array<{ x0: number; x1: number }> = [];
    for (let k = a; k <= b; k++) for (const p of lines[k]!) {
      if (!data[k] || p.x1 <= nameEnd + 1 || names(lines[k]!).includes(p)) continue;
      const hit = fcols.filter((c) => p.x0 < c.x1 && c.x0 < p.x1);
      const m = { x0: Math.min(p.x0, ...hit.map((c) => c.x0)), x1: Math.max(p.x1, ...hit.map((c) => c.x1)) };
      for (const c of hit) fcols.splice(fcols.indexOf(c), 1);
      fcols.push(m);
    }
    fcols.sort((x, y) => x.x0 - y.x0);
    const headLine = (() => { for (let k = a - 1; k >= 0 && k >= a - 4; k--) { const l = lines[k]!; if (l.some(isProse)) return null; if (!isDataLine(l)) return l; } return null; })();
    const heads = headLine ? headLine.filter((p) => p.x0 > nameEnd - 1 && !isFigureCell(p.text)).sort((x, y) => x.x0 - y.x0) : [];
    const byOrder = (p: Piece): string[] => { const i = fcols.findIndex((c) => p.x0 < c.x1 && c.x0 < p.x1); return heads.length === fcols.length && i >= 0 ? [heads[i]!.text] : []; };
    for (let k = a; k <= b; k++) {
      done.add(k);
      if (!data[k]) continue;   // a lone name between rows: given to its rows below
      const l = lines[k]!;
      const own = names(l);
      const rowNames = cols.map((_, ci) => {
        const mine = own.find((p) => colOf(p) === ci);
        if (mine) return mine.text;
        let best: Piece | null = null, bd = Number.POSITIVE_INFINITY, bm = 0, second = Number.POSITIVE_INFINITY, sm = 0;
        for (let m = a; m <= b; m++) { if (m === k) continue; const p = names(lines[m]!).find((q) => colOf(q) === ci); if (!p) continue; const d = Math.abs(lines[m]![0]!.y - l[0]!.y) + (m > k ? 0.01 : 0); if (d < bd) { second = bd; sm = bm; bd = d; bm = m; best = p; } else if (d < second) { second = d; sm = m; } }
        // a merged name is given to the rows around it: borrowed from the nearest, never from a tie between one above and one below, and there must be one
        if (DIAG) { if (!best) DIAG.unfilled++; else if (Number.isFinite(second) && Math.abs(second - bd) < 1.5 && (sm > k) !== (bm > k)) DIAG.ties++; }
        return best?.text ?? '';
      }).filter(Boolean);
      const figs = l.slice(own.length ? l.indexOf(own.at(-1)!) + 1 : 0).filter((p) => isFigureCell(p.text) || !own.includes(p));
      const seenHeads = new Set<string>();
      if (DIAG) DIAG.rows++;
      out.push('\u0002' + [...rowNames, ...figs.map((p) => {
        const h = headerOf(lines, k, p, prev); const o = h.length ? h : byOrder(p);
        if (DIAG && isFigureCell(p.text)) { if (!o.length) DIAG.headerless++; else { const key = o.join(' / '); if (seenHeads.has(key)) DIAG.dupHeaders++; seenHeads.add(key); } }
        return o.length ? `${o.join('\u0001')}\u0003${p.text}` : p.text;   // internal marks: \u0002 a data line, \u0001 between header levels, \u0003 between a header and its value
      })].join(' | '));
    }
  }
  // the other lines as they are, in their place
  const res: string[] = [];
  let bi = 0;
  for (let k = 0; k < lines.length; k++) {
    if (done.has(k)) { const [a, b] = blocks[bi]!; if (k === b) { res.push(...out.splice(0, lines.slice(a, b + 1).filter((_, n) => data[a + n]).length)); bi++; } continue; }
    res.push(lines[k]!.map((p) => p.text).join('   '));
  }
  return res.join('\n');
}

/** Every page of a text PDF as table text (pages that continue a table take the previous page's header). */
export async function pdfTableTexts(bytes: Uint8Array, maxPages: number): Promise<string[]> {
  const pages = (await pdfPieces(bytes, maxPages)).map(linesOf);
  return pages.map((ls, i) => tableText(ls, i ? pages[i - 1]! : null));
}

/** tableText and what it noticed. */
export function analyzeTablePage(input: readonly Piece[][], prev: readonly Piece[][] | null = null): { text: string; addendum: string; diag: TableDiag } {
  const diag: TableDiag = { rows: 0, turned: input.some((l) => l.some((p) => p.turned)), headerless: 0, fromPrev: 0, ties: 0, unfilled: 0, dupHeaders: 0 };
  DIAG = diag;
  try { const internal = tableTextInternal(input, prev); return { text: clean(internal), addendum: rebuiltAddendum(internal), diag }; } finally { DIAG = null; }
}

const clean = (t: string) => t.replaceAll('\u0002', '').replaceAll('\u0001', ' / ').replaceAll('\u0003', ': ');
/** The page with each data line's figures tied to their FULL headers ("Group / Column: value") and its row names filled in, the other lines as they are (the research form of round 5.1; not what the model is sent). */
export function tableText(input: readonly Piece[][], prev: readonly Piece[][] | null = null): string { return clean(tableTextInternal(input, prev)); }

/** The marker of the table section added under a page's plain text. */
export const ADDENDUM_HEAD = 'The same table, each figure with its column:';

/**
 * THE ADDENDUM (round 5.1b, G2): the rebuilt lines of a page's tables for the model, to be written UNDER the page's plain text. Each line is the row's names, then each figure as `leaf: value`
 * ("40FR: 3,400"): a figure carries ONLY its own column header, never the group header over it (a group word such as "Flat rack" copied into the evidence the model quotes was read by the
 * reader's unit check as "flat", a lump sum: REVIEW-LATER 5.1b). The group headers are written ONCE, in a legend line above the table ("Columns: Open top: 20OT, 40OT. Flat rack: 20FR, 40FR."),
 * and where two columns of a table have the same leaf header each is tagged with its position ("Min #1", "Min #2"). Only the lines of tables are here: the page's other lines are in the plain text.
 */
export function rebuiltAddendum(internal: string): string {
  const out: string[] = [];
  const lines = internal.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.startsWith('\u0002')) continue;
    let j = i;
    while (j + 1 < lines.length && lines[j + 1]!.startsWith('\u0002')) j++;
    const block = lines.slice(i, j + 1).map((l) => l.slice(1).split(' | ').map((c) => (c.includes('\u0003') ? { path: c.slice(0, c.indexOf('\u0003')).split('\u0001'), value: c.slice(c.indexOf('\u0003') + 1) } : { path: null as string[] | null, value: c })));
    // distinct columns in order of first appearance; a leaf shared by two columns gets a position
    const cols: string[][] = [];
    for (const r of block) for (const c of r) if (c.path && !cols.some((x) => x.join('\u0001') === c.path!.join('\u0001'))) cols.push(c.path);
    const leaves = cols.map((c) => c.at(-1)!);
    const tag = (path: string[]): string => { const k = cols.findIndex((x) => x.join('\u0001') === path.join('\u0001')); const leaf = path.at(-1)!; return leaves.filter((l) => l === leaf).length > 1 ? `${leaf} #${leaves.slice(0, k + 1).filter((l) => l === leaf).length}` : leaf; };
    const groups = new Map<string, string[]>();
    for (const c of cols) if (c.length > 1) groups.set(c.slice(0, -1).join(' / '), [...(groups.get(c.slice(0, -1).join(' / ')) ?? []), tag(c)]);
    if (groups.size) out.push(`Columns: ${[...groups].map(([g, ls]) => `${g}: ${ls.join(', ')}`).join('. ')}.`);
    for (const r of block) out.push(r.map((c) => (c.path ? `${tag(c.path)}: ${c.value}` : c.value)).join(' | '));
    i = j;
  }
  return out.join('\n');
}

/** The addendum of a page, from the page's lines (the same pass as tableText). */
export function pageAddendum(input: readonly Piece[][], prev: readonly Piece[][] | null = null): string { return rebuiltAddendum(tableTextInternal(input, prev)); }
