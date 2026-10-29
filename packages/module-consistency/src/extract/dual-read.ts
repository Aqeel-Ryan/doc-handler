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
 *   disagrees                   0, so the field goes to review with both readings
 *   vision could not read it    capped below the auto-apply threshold
 *   vision read unavailable     every critical field capped below the threshold
 *   vision saw a value OCR missed  reported as missing; blocks auto-apply
 */
export const UNCONFIRMED_CAP = 0.9;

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
      if (hit) continue;
      if (visionNorms.length === 0) cap(c, UNCONFIRMED_CAP, 'dual read found no value to confirm this');
      else cap(c, 0, `dual read disagrees: vision read ${visionItems.map((s) => `"${s}"`).join(', ')}`);
    }
    for (const v of visionNorms) {
      if (!v.norm || !items.some((c) => c.norm && sameValue(c.norm, v.norm!))) missing.push({ path, value: v.raw });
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
  if (v && sameValue(c.norm, v)) return;
  cap(c, 0, `dual read disagrees: vision read "${vision}"`);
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
