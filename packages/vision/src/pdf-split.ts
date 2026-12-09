import { LIMITS, planCounts, planPdfPages, renderPdfPage, type PageKind } from '@spot/filetext';
import type { JsonTaskImage } from '@spot/kernel';

/**
 * A PDF, page by page (decision 70, round 4.1): "Text PDFs: the text is taken out on our server, shielded, and sent as text. Never as an image. A page with no text layer is treated as an image."
 * A page with a text layer (at least MIN_TEXT_CHARS_PER_PAGE characters) is TEXT: a PDF whose every page is text goes to the text reading as before (it is never rendered); in a PDF with both kinds
 * the text pages' text goes into the vision call's text (shielded by the gateway like any text). A page with no text layer is rendered here to an image and goes through the local reading step.
 * A PDF is never sent to the model as a document.
 */
export interface PdfSplit { error?: string; pages: number; textPages: Array<{ page: number; text: string }>; imagePages: number[]; /** round 5.1b: how the pages were chosen (kinds and counts only) */ kinds?: Record<PageKind, number> }

export async function splitPdf(bytes: Uint8Array): Promise<PdfSplit> {
  try {
    // round 5.1b (decision 70): per page, the rebuilt table text, the plain text, or an image (no text layer, or a table that cannot be rebuilt with confidence): packages/filetext/src/pdf-plan.ts
    const r = await planPdfPages(bytes, LIMITS.maxPages);
    return { pages: r.pages, textPages: r.plan.filter((p) => p.kind !== 'image').map((p) => ({ page: p.page, text: p.text })), imagePages: r.plan.filter((p) => p.kind === 'image').map((p) => p.page), kinds: planCounts(r.plan) };
  } catch (e) {
    return { error: e instanceof Error && e.message ? e.message.slice(0, 120) : 'could not read the file', pages: 0, textPages: [], imagePages: [] };
  }
}

/** The image-only pages as JPEG images, in page order. Throws when a page cannot be rendered. */
export async function renderPages(bytes: Uint8Array, pages: readonly number[]): Promise<JsonTaskImage[]> {
  const out: JsonTaskImage[] = [];
  for (const p of pages) out.push({ mediaType: 'image/jpeg', data: await renderPdfPage(bytes, p) });
  return out;
}
