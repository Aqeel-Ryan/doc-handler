/**
 * Extraction scoring against ground truth (the accuracy gate). Pure: no database, no model. The golden test feeds it what the pipeline
 * extracted from the synthetic corpus (test-corpus-synthetic) and compares the result with a committed baseline, so a change that makes
 * reading worse, above all reading of scanned documents, fails CI.
 *
 * What is measured is RECALL per field: is the correct value among the values extracted from any document of the shipment? A wrong
 * value on one document and a right one on another counts as found; catching the wrong one is the reconciliation engine's job and has
 * its own tests. Money, weights and counts compare as numbers; names ignore case, punctuation and the legal-form suffix.
 */
export type FieldKind = 'text' | 'number' | 'hs' | 'list';

export const FIELD_MAP: Record<string, { paths: RegExp; kind: FieldKind }> = {
  shipper_name: { paths: /^parties\.shipper_name$/, kind: 'text' },
  consignee_name: { paths: /^parties\.consignee_name$/, kind: 'text' },
  goods_description: { paths: /^cargo\.goods_description$/, kind: 'text' },
  hs_code: { paths: /^(cargo\.hs_codes(\[\d+\])?|commercial\.lines\[\d+\]\.hs_code)$/, kind: 'hs' },
  package_count: { paths: /^cargo\.package_count$/, kind: 'number' },
  gross_weight_kg: { paths: /^cargo\.gross_weight_kg$/, kind: 'number' },
  net_weight_kg: { paths: /^cargo\.net_weight_kg$/, kind: 'number' },
  volume_cbm: { paths: /^cargo\.volume_cbm$/, kind: 'number' },
  incoterm: { paths: /^commercial\.incoterm$/, kind: 'text' },
  currency: { paths: /^commercial\.currency$/, kind: 'text' },
  country_of_origin: { paths: /^commercial\.country_of_origin$/, kind: 'text' },
  container_numbers: { paths: /^cargo\.containers(\[\d+\](\.number)?)?$/, kind: 'list' },
};

export interface Extracted { path: string; raw: string | null; norm: unknown }
export type Truth = Record<string, unknown>;

const LEGAL = /\b(W\.?L\.?L\.?|L\.?L\.?C\.?|CO\.?|COMPANY|LTD|LIMITED|PVT|PRIVATE|INC|FZE|FZC|FZCO|P\.?J\.?S\.?C\.?|S\.?A\.?)\b/g;
const name = (s: string) => s.toUpperCase().replace(LEGAL, ' ').replace(/[^A-Z0-9؀-ۿ]/g, '');
const alnum = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const digits = (s: string) => s.replace(/\D/g, '');

function textOf(e: Extracted): string[] {
  const v = e.norm && typeof e.norm === 'object' && 'v' in (e.norm as object) ? (e.norm as { v: unknown }).v : null;
  const out: string[] = [];
  if (typeof v === 'string' || typeof v === 'number') out.push(String(v));
  if (Array.isArray(v)) for (const x of v) if (typeof x === 'string' || typeof x === 'number') out.push(String(x));
  if (e.raw) out.push(e.raw);
  return out;
}
const numbersOf = (e: Extracted): number[] => textOf(e).flatMap((t) => (t.match(/-?\d[\d,]*\.?\d*/g) ?? []).map((n) => Number(n.replace(/,/g, '')))).filter(Number.isFinite);

function oneMatches(kind: FieldKind, truth: unknown, e: Extracted): boolean {
  switch (kind) {
    case 'text': { const t = name(String(truth)); return !!t && textOf(e).some((x) => { const g = name(x); return g === t || (g.length > 4 && t.length > 4 && (g.includes(t) || t.includes(g))); }); }
    case 'number': { const t = Number(truth); return numbersOf(e).some((g) => Math.abs(g - t) <= Math.max(0.005 * Math.abs(t), 0.01)); }
    case 'hs': { const t = digits(String(truth)).slice(0, 6); return t.length === 6 && textOf(e).some((x) => digits(x).startsWith(t)); }
    case 'list': return textOf(e).some((x) => alnum(x) === alnum(String(truth)));
  }
}

/** Which ground-truth fields were found among the extracted values. */
export function scoreShipment(truth: Truth, extracted: Extracted[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [field, spec] of Object.entries(FIELD_MAP)) {
    const want = truth[field];
    if (want === undefined || want === null || (Array.isArray(want) && !want.length)) continue;
    const pool = extracted.filter((e) => spec.paths.test(e.path));
    const items = Array.isArray(want) ? want : [want];
    out[field] = items.every((item) => pool.some((e) => oneMatches(spec.kind, item, e)));
  }
  return out;
}

export interface Tally { hits: number; total: number }
/**
 * Which documents a number comes from. Every report says so on its first line. Until real scans have been measured (pnpm real:eval, see
 * docs/guides/real-scan-intake.md) the only honest label is "synthetic only": made-up documents, clean except one synthetic scan. Real and synthetic
 * results are scored and reported separately (real: eval/real-scans.ts) and a baseline of one corpus is never compared with the other's.
 */
export type Corpus = 'synthetic' | 'real';
export const SYNTHETIC_ONLY = 'SYNTHETIC ONLY: made-up documents. This says nothing yet about real scans or phone photos.';
export const bannerFor = (corpus: Corpus, realMeasured: boolean): string =>
  corpus === 'real' ? 'REAL SCANS: measured with the local OCR only (no model).' : realMeasured ? `${SYNTHETIC_ONLY} Real scans are reported separately in docs/REAL_SCAN_REPORT.md.` : `${SYNTHETIC_ONLY} No real scans have been measured yet (docs/END-CHECKLIST.md, section F).`;

export interface EvalSummary {
  corpus: Corpus;
  overall: Tally;
  /** Documents that are phone photos or scans: the number that matters most. */
  scanned: Tally;
  perField: Record<string, Tally>;
  /** Open blocking problems on the clean control shipment (should be 0). */
  controlOpenFindings: number | null;
  /** Shipments with no recorded model output: they read nothing in replay, so they are left out of the tallies above and named here. */
  unrecorded: string[];
}

export function summarise(runs: Array<{ dir?: string; recorded?: boolean; scanned: boolean; control: boolean; fields: Record<string, boolean>; openFindings?: number }>): EvalSummary {
  const s: EvalSummary = { corpus: 'synthetic', overall: { hits: 0, total: 0 }, scanned: { hits: 0, total: 0 }, perField: {}, controlOpenFindings: null, unrecorded: [] };
  for (const r of runs) {
    if (r.recorded === false) { s.unrecorded.push(r.dir ?? '?'); continue; }
    for (const [f, ok] of Object.entries(r.fields)) {
      const t = (s.perField[f] ??= { hits: 0, total: 0 });
      t.total++; s.overall.total++; if (r.scanned) s.scanned.total++;
      if (ok) { t.hits++; s.overall.hits++; if (r.scanned) s.scanned.hits++; }
    }
    if (r.control && r.openFindings !== undefined) s.controlOpenFindings = (s.controlOpenFindings ?? 0) + r.openFindings;
  }
  return s;
}

export interface Tolerance { overallHits: number; fieldHits: number; scannedHits: number }
/** Defaults: one field of slack overall and per field, none for scanned documents. */
export const DEFAULT_TOLERANCE: Tolerance = { overallHits: 1, fieldHits: 1, scannedHits: 0 };

/** What got worse than the committed baseline. An empty list passes. A change in the corpus (a different total) is itself a failure: refresh the baseline on purpose. */
export function compareToBaseline(now: EvalSummary, base: EvalSummary, tol: Tolerance = DEFAULT_TOLERANCE): string[] {
  const bad: string[] = [];
  if ((base.corpus ?? 'synthetic') !== now.corpus) return [`these are different corpora (${base.corpus ?? 'synthetic'} baseline, ${now.corpus} run): they are never compared`];
  if (now.overall.total !== base.overall.total) bad.push(`the corpus changed (${base.overall.total} checks before, ${now.overall.total} now): refresh the baseline on purpose`);
  if (now.overall.hits < base.overall.hits - tol.overallHits) bad.push(`overall: ${now.overall.hits}/${now.overall.total} found, baseline ${base.overall.hits}/${base.overall.total}`);
  if (now.scanned.hits < base.scanned.hits - tol.scannedHits) bad.push(`scanned documents: ${now.scanned.hits}/${now.scanned.total} found, baseline ${base.scanned.hits}/${base.scanned.total}`);
  for (const [f, b] of Object.entries(base.perField)) {
    const n = now.perField[f] ?? { hits: 0, total: 0 };
    if (n.hits < b.hits - tol.fieldHits) bad.push(`${f}: ${n.hits}/${n.total} found, baseline ${b.hits}/${b.total}`);
  }
  if (now.unrecorded.length > base.unrecorded.length) bad.push(`${now.unrecorded.length} shipment(s) have no recorded model output (baseline ${base.unrecorded.length}): ${now.unrecorded.join(', ')}`);
  if (base.controlOpenFindings !== null && (now.controlOpenFindings ?? 0) > base.controlOpenFindings) bad.push(`the clean control shipment now has ${now.controlOpenFindings} open problem(s), baseline ${base.controlOpenFindings}`);
  return bad;
}

export const pct = (t: Tally) => (t.total ? `${((100 * t.hits) / t.total).toFixed(1)}%` : 'n/a');
