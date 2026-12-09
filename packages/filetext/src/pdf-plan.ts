import { pdfPageTexts, type PdfPageText } from './pdf-pages.ts';
import { ADDENDUM_HEAD, analyzeTablePage, linesOf, pdfPieces, type TableDiag } from './pdf-tables.ts';

/**
 * HOW EACH PAGE OF A TEXT PDF GOES TO THE MODEL (round 5.1b, decision 70 and the owner's ruling of 9 Dec 2026: "Where a page's table cannot be rebuilt with confidence ... send that page as an image
 * through the black-out path. A text PDF must never read worse than it did as an image."). Per page, one of three kinds:
 *   - 'image':   the page has no text layer, OR it has a table that cannot be rebuilt with CONFIDENCE (below): it is rendered to an image and goes through the local reading step (names blacked out,
 *                the placeholder in the box) like any scanned page; NOT as rebuilt text and NOT as the plain text;
 *   - 'rebuilt': the page has a table (at least MIN_TABLE_ROWS lines of figures) rebuilt with confidence: its text is TODAY'S PLAIN TEXT of the page, and under it ADDENDUM_HEAD and the rebuilt table lines (row names
 *                on every line, each figure with its own column header only, the group headers once in a legend line: pdf-tables.ts `rebuiltAddendum`; the owner's choice of 9 Dec 2026: option A, G1, G2);
 *   - 'plain':   a page with a text layer and no table: the plain text as before (each printed line, its pieces joined by three spaces).
 * CONFIDENCE (every one must hold; the reason of the first that fails is recorded): no rotated text on the page; every figure cell has its header on THIS page (a table continued from the page before
 * without its own header is not rebuilt: the header would be borrowed); every merged row name is tied to its rows (some name was found for the column, and it was not a tie between one above and
 * one below); no two figures of a line have the same header (two cells of one column on a line means a column was read wrong). Totals and row counts are not checked (not built; REVIEW-LATER 5.1b).
 * ONE FORM PER PDF (G1, 9 Dec 2026): if any page of a PDF needs an image, EVERY page of that PDF is an image (never text and image pages in one call: the model transcribed only the image page of such a call).
 * Nothing here leaves the server, nothing is written; the plan holds counts and kinds, and the text of the pages that are sent as text.
 */
export const MIN_TABLE_ROWS = 2;
export type PageKind = 'rebuilt' | 'plain' | 'image';
export interface PagePlan { page: number; kind: PageKind; /** why (kinds only, never text) */ reason: string; /** the text to send, for 'rebuilt' and 'plain' ('' for 'image') */ text: string; rows: number }
export interface PdfPlan { pages: number; plan: PagePlan[]; /** the plain texts, as pdfPageTexts gives them */ perPage: PdfPageText[] }

/** The reason a rebuilt table is not trusted, or null when it is. */
export function lowConfidence(d: TableDiag): string | null {
  if (d.turned) return 'rotated text';
  if (d.fromPrev > 0) return 'a table split across pages without its own header';
  if (d.headerless > 0) return 'a figure whose column cannot be told';
  if (d.unfilled > 0 || d.ties > 0) return 'a merged name that cannot be tied to its rows';
  if (d.dupHeaders > 0) return 'two figures of one line under one header';
  return null;
}

export async function planPdfPages(bytes: Uint8Array, maxPages: number): Promise<PdfPlan> {
  const per = await pdfPageTexts(bytes, maxPages);
  const hasTable = per.perPage.some((p) => p.hasText);
  const lines = hasTable ? (await pdfPieces(bytes, maxPages)).map(linesOf) : [];
  const plan = per.perPage.map((p, i): PagePlan => {
    if (!p.hasText) return { page: p.page, kind: 'image', reason: 'no text layer', text: '', rows: 0 };
    const a = analyzeTablePage(lines[i] ?? [], i ? lines[i - 1] ?? null : null);
    if (a.diag.rows < MIN_TABLE_ROWS) return { page: p.page, kind: 'plain', reason: 'no table', text: p.text, rows: a.diag.rows };
    const why = lowConfidence(a.diag);
    return why ? { page: p.page, kind: 'image', reason: why, text: '', rows: a.diag.rows } : { page: p.page, kind: 'rebuilt', reason: 'table rebuilt with confidence', text: `${p.text}\n\n${ADDENDUM_HEAD}\n${a.addendum}`, rows: a.diag.rows };
  });
  // G1: one form per PDF
  if (plan.some((p) => p.kind === 'image') && plan.some((p) => p.kind !== 'image')) for (const p of plan) if (p.kind !== 'image') { p.reason = `one form per PDF: another page needs an image (${plan.find((q) => q.kind === 'image')!.reason})`; p.kind = 'image'; p.text = ''; }
  return { pages: per.pages, plan, perPage: per.perPage };
}

/** Kinds and counts of a plan (what is recorded: never text). */
export const planCounts = (plan: readonly PagePlan[]): Record<PageKind, number> => ({ rebuilt: plan.filter((p) => p.kind === 'rebuilt').length, plain: plan.filter((p) => p.kind === 'plain').length, image: plan.filter((p) => p.kind === 'image').length });
