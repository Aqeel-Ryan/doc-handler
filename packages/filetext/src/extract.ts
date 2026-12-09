import { docxToText, xlsxToText } from './office.ts';
import { pdfText } from './pdf.ts';
import { planCounts, planPdfPages, type PageKind } from './pdf-plan.ts';

/**
 * Text-layer extraction only (no OCR, no rasterising, no images) from PDF, Word (.docx), Excel (.xlsx, .csv) and plain text / .eml.
 * Never throws. Pure in-memory: no network, no filesystem writes.
 */
export const LIMITS = { maxBytes: 20 * 1024 * 1024, maxPages: 200, maxChars: 200_000, timeMs: 8_000, minCharsPerPage: 20 } as const;

export type ExtractKind = 'pdf' | 'word' | 'excel' | 'text' | 'unsupported';
export interface ExtractInput { filename: string; mime: string; bytes: Uint8Array }
export interface ExtractResult {
  kind: ExtractKind;
  text: string;
  pages?: number;
  textLayer: boolean;
  scanned: boolean;
  truncated: boolean;
  error?: string;
  /** A PDF (round 5.1b): the pages whose table could not be rebuilt with confidence, or that have no text layer: NOT in `text`; they go as images through the black-out path (see pdf-plan.ts). */
  imagePages?: number[];
  /** A PDF: how its pages were chosen (kinds and counts only). */
  pageKinds?: Record<PageKind, number>;
}

const empty = (kind: ExtractKind, error?: string): ExtractResult => ({ kind, text: '', textLayer: false, scanned: false, truncated: false, ...(error ? { error } : {}) });

function detect(filename: string, mime: string): { kind: ExtractKind; reason?: string; csv?: boolean } {
  const name = filename.toLowerCase();
  const m = mime.toLowerCase().split(';')[0]!.trim();
  if (name.endsWith('.pdf') || m === 'application/pdf') return { kind: 'pdf' };
  if (name.endsWith('.docx') || m === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return { kind: 'word' };
  if (name.endsWith('.doc') || m === 'application/msword') return { kind: 'unsupported', reason: 'legacy .doc (binary Word) is not supported; save it as .docx or PDF' };
  if (name.endsWith('.xlsx') || m === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') return { kind: 'excel' };
  if (name.endsWith('.xls') || m === 'application/vnd.ms-excel') return { kind: 'unsupported', reason: 'legacy .xls (binary Excel) is not supported; save it as .xlsx or .csv' };
  if (name.endsWith('.csv') || name.endsWith('.tsv') || m === 'text/csv' || m === 'text/tab-separated-values') return { kind: 'excel', csv: true };
  if (/\.(txt|eml|text|log)$/.test(name) || m.startsWith('text/') || m === 'message/rfc822') return { kind: 'text' };
  return { kind: 'unsupported', reason: `unsupported file type${mime ? ` (${mime})` : ''}` };
}

function cap(text: string): { text: string; truncated: boolean } {
  return text.length > LIMITS.maxChars ? { text: text.slice(0, LIMITS.maxChars), truncated: true } : { text, truncated: false };
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes.subarray(0, LIMITS.maxChars * 4)).replace(/^\uFEFF/, '').replace(/\0/g, '');
}

async function run(input: ExtractInput, deadline: number): Promise<ExtractResult> {
  const d = detect(input.filename, input.mime);
  if (d.kind === 'unsupported') return empty('unsupported', d.reason);
  if (input.bytes.byteLength > LIMITS.maxBytes) return empty(d.kind, `file is larger than ${LIMITS.maxBytes / 1024 / 1024} MB`);
  if (input.bytes.byteLength === 0) return empty(d.kind, 'file is empty');

  if (d.kind === 'pdf') {
    const r = await pdfText(input.bytes, LIMITS.maxPages, LIMITS.maxChars, deadline);
    const read = Math.min(r.pages, LIMITS.maxPages);
    const scanned = read > 0 && r.chars < LIMITS.minCharsPerPage * read;
    // round 5.1b: a page with a table is sent as the rebuilt table text when the rebuild is trustworthy, as an image when it is not; a page with no table keeps the plain text (unchanged bytes)
    let text = scanned ? '' : r.text, imagePages: number[] | undefined, pageKinds: Record<PageKind, number> | undefined;
    if (!scanned && r.chars > 0) {
      const plan = await planPdfPages(input.bytes, LIMITS.maxPages);
      pageKinds = planCounts(plan.plan);
      if (pageKinds.rebuilt || pageKinds.image) {
        text = plan.plan.filter((p) => p.kind !== 'image').map((p) => p.text).join('\n');
        imagePages = plan.plan.filter((p) => p.kind === 'image').map((p) => p.page);
      }
    }
    const c = cap(text);
    return { kind: 'pdf', text: c.text, pages: r.pages, textLayer: !scanned && r.chars > 0, scanned, truncated: r.truncated || c.truncated, ...(imagePages?.length ? { imagePages } : {}), ...(pageKinds ? { pageKinds } : {}) };
  }
  if (d.kind === 'word' || (d.kind === 'excel' && !d.csv)) {
    const raw = d.kind === 'word' ? docxToText(input.bytes) : xlsxToText(input.bytes, LIMITS.maxChars);
    const c = cap(raw);
    return { kind: d.kind, text: c.text, textLayer: c.text.trim().length > 0, scanned: false, truncated: c.truncated };
  }
  const c = cap(decodeText(input.bytes));
  return { kind: d.kind, text: c.text, textLayer: c.text.trim().length > 0, scanned: false, truncated: c.truncated };
}

export async function extractText(input: ExtractInput): Promise<ExtractResult> {
  const kind = (() => { try { return detect(input.filename ?? '', input.mime ?? '').kind; } catch { return 'unsupported' as const; } })();
  let timer: NodeJS.Timeout | undefined;
  try {
    const deadline = Date.now() + LIMITS.timeMs;
    const timeout = new Promise<ExtractResult>((resolve) => {
      timer = setTimeout(() => resolve(empty(kind, `timed out after ${LIMITS.timeMs / 1000} s`)), LIMITS.timeMs);
    });
    return await Promise.race([run({ filename: input.filename ?? '', mime: input.mime ?? '', bytes: input.bytes }, deadline), timeout]);
  } catch (e) {
    return empty(kind, e instanceof Error && e.message ? e.message : 'could not read the file');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The filename without its extension, split on separators and camelCase, lower-cased: for a shipping-words check. */
export function fileNameWords(filename: string): string[] {
  const base = (filename.split(/[\\/]/).pop() ?? '').replace(/\.[A-Za-z0-9]{1,6}$/, '');
  return base.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s_\-.,;:()[\]{}+&@#~]+/).map((w) => w.toLowerCase()).filter(Boolean);
}
