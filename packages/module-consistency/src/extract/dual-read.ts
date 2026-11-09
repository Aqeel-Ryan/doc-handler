import {
  DOC_FIELDS, FIELD_CATALOGUE, inferDateOrder, normaliseValue,
  type DateOrder, type DocType, type FieldDef, type FieldType, type LlmResult, type NormalisedValue, type VisionReadOutput,
} from '@marsa/kernel';
import type { FieldCandidate } from './postprocess.ts';

/**
 * Fault checking layer 2 for scan-sourced documents (docs/archive/NEXT-OCR-AND-UI.md). The OCR-derived
 * value stays the stored value — it has block ids and provenance. The independent vision read
 * only moves confidence:
 *
 *   agrees                      unchanged
 *   differs only by OCR misreads  unchanged; the vision spelling replaces the OCR one (ocrMisread)
 *   disagrees                   0, so the field goes to review with both readings
 *   vision could not read it    capped below the auto-apply threshold
 *   vision read unavailable     every critical field capped below the threshold
 *   vision saw a value OCR missed  reported as missing; blocks auto-apply
 */
export const UNCONFIRMED_CAP = 0.9;
/** Recorded on a field the vision read confirmed: independent evidence for corroborate.ts. */
export const DUAL_READ_AGREES = 'dual read agrees';

/** Critical paths of a document type in the shape the vision reader is asked for: scalars and whole lists. */
export function dualReadPaths(docType: DocType): string[] {
  return DOC_FIELDS[docType].filter((p) => !!(FIELD_CATALOGUE as Record<string, FieldDef>)[p]?.critical);
}

export interface DualReadMissing {
  path: string;
  value: string;
}

export interface DualReadOutcome {
  status: 'compared' | 'unavailable';
  detail?: string;
  /** Values the vision read found that no OCR-derived candidate matches. */
  missing: DualReadMissing[];
}

export function applyDualRead(docType: DocType, candidates: FieldCandidate[], result: LlmResult<VisionReadOutput> | { status: 'error'; error: string }): DualReadOutcome {
  const critical = candidates.filter((c) => c.critical);
  if (result.status !== 'ok') {
    const detail = 'error' in result ? result.error : 'unknown error';
    for (const c of critical) cap(c, UNCONFIRMED_CAP, `dual read unavailable (${result.status}): cannot cross-check a scanned value`);
    return { status: 'unavailable', detail, missing: [] };
  }
  const out = result.output;
  const { order } = inferDateOrder(candidates.filter((c) => c.type === 'date' || c.type === 'datetime').map((c) => c.raw), 'DMY');
  const missing: DualReadMissing[] = [];

  for (const path of dualReadPaths(docType)) {
    const def = (FIELD_CATALOGUE as Record<string, FieldDef>)[path]!;
    const vision = out[path];
    if (def.kind === 'scalar') {
      const c = critical.find((x) => x.path === path);
      const v = typeof vision === 'string' && vision.trim() ? vision : null;
      if (!c) {
        if (v) missing.push({ path, value: v });
        continue;
      }
      compareOne(c, v, def.type, order);
      continue;
    }
    // list: plain items (hs_codes[i]) or the critical sub-field of records (containers[i].number)
    const sub = typeof def.item === 'string' ? null : Object.entries(def.item).find(([, s]) => s.critical);
    const itemType: FieldType = typeof def.item === 'string' ? def.item : sub![1].type;
    const items = critical.filter((x) => (sub ? new RegExp(`^${escape(path)}\\[\\d+\\]\\.${sub[0]}$`) : new RegExp(`^${escape(path)}\\[\\d+\\]$`)).test(x.path));
    const visionItems = (Array.isArray(vision) ? vision : typeof vision === 'string' ? [vision] : []).filter((s) => s.trim());
    const visionNorms = visionItems.map((s) => ({ raw: s, norm: norm(itemType, s, order) }));
    for (const c of items) {
      if (!c.norm) continue; // already 0 from parsing
      const hit = visionNorms.find((v) => v.norm && sameValue(c.norm!, v.norm));
      if (hit) {
        c.reasons.push(DUAL_READ_AGREES);
        continue;
      }
      const near = visionNorms.find((v) => v.norm && ocrMisread(c.norm!, v.norm));
      if (near) {
        adoptVision(c, near.raw, near.norm!);
        continue;
      }
      if (visionNorms.length === 0) cap(c, UNCONFIRMED_CAP, 'dual read found no value to confirm this');
      else cap(c, 0, `dual read disagrees: vision read ${visionItems.map((s) => `"${s}"`).join(', ')}`);
    }
    for (const v of visionNorms) {
      if (!v.norm || !items.some((c) => c.norm && (sameValue(c.norm, v.norm!) || ocrMisread(c.norm, v.norm!)))) missing.push({ path, value: v.raw });
    }
  }
  return { status: 'compared', missing };
}

function compareOne(c: FieldCandidate, vision: string | null, type: FieldType, order: DateOrder) {
  if (!c.norm) return;
  if (vision === null) {
    cap(c, UNCONFIRMED_CAP, 'dual read could not read this value');
    return;
  }
  const v = norm(type, vision, order);
  if (v && sameValue(c.norm, v)) {
    c.reasons.push(DUAL_READ_AGREES);
    return;
  }
  if (v && ocrMisread(c.norm, v)) {
    adoptVision(c, vision, v);
    return;
  }
  cap(c, 0, `dual read disagrees: vision read "${vision}"`);
}

/**
 * Text the two reads agree on except for what OCR typically gets wrong: look-alike glyphs (l/I/1, O/0)
 * and the odd dropped or swapped letter ("AI Masah", "A Masah", "Bullding" for "Al Masah Building").
 * Text only: codes and numbers stay exact (container numbers have their own check digit).
 */
export function ocrMisread(a: NormalisedValue, b: NormalisedValue): boolean {
  if (a.t !== 'text' || b.t !== 'text') return false;
  const x = foldGlyphs(a.commercial);
  const y = foldGlyphs(b.commercial);
  if (x === y) return true;
  // one stray letter per 15 characters, at most 2; short names must match after folding
  const allowed = Math.min(2, Math.floor(Math.max(x.length, y.length) / 15));
  return allowed > 0 && editDistance(x, y, allowed) <= allowed;
}

/** The vision read is the better reading of the same text: keep it, with its provenance in the reasons. */
export const CORRECTED_BY_DUAL_READ = 'corrected to the dual read';
function adoptVision(c: FieldCandidate, vision: string, v: NormalisedValue) {
  c.reasons.push(`OCR read "${c.raw}"; ${CORRECTED_BY_DUAL_READ} "${vision}"`);
  c.raw = vision;
  c.norm = v;
}

function foldGlyphs(s: string): string {
  return s.replace(/[I1|]/g, 'L').replace(/0/g, 'O');
}

/** Levenshtein distance, stopping early once every path exceeds max. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...cur) > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

function cap(c: FieldCandidate, ceiling: number, reason: string) {
  if (c.confidence > ceiling) c.confidence = ceiling;
  c.reasons.push(reason);
}

function norm(type: FieldType, raw: string, order: DateOrder): NormalisedValue | null {
  const r = normaliseValue(type, raw, { dateOrder: order });
  return r.ok ? r.value : null;
}

export function sameValue(a: NormalisedValue, b: NormalisedValue): boolean {
  if (a.t !== b.t) return false;
  switch (a.t) {
    case 'text': return a.commercial === (b as typeof a).commercial;
    case 'number': return Math.abs(a.v - (b as typeof a).v) < 1e-6;
    case 'datetime': return JSON.stringify(a.v) === JSON.stringify((b as typeof a).v);
    default: return a.v === (b as typeof a).v;
  }
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
