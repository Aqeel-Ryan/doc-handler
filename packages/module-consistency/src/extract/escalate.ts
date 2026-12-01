/**
 * Per-field escalation (model routing, docs/guides/model-routing.md). After the first read (and, for a scan, the vision cross-check), each field is
 * looked at on its own: which routing triggers apply to it? Only those fields go to the task's escalation model, never the whole document or shipment.
 * The existing second-read rule decides what is ACCEPTED: the stronger model must read the same normalised value and cite it verbatim; anything
 * else stays held exactly as before. The model is logged per field (extracted_field.read_model, escalated_because).
 *
 * Triggers recognised here: low_confidence (the model hedged, or OCR confidence was low on the cited text), ocr_vision_conflict (the vision
 * cross-check disagreed or could not read it), noisy_scan (the page measured above NOISY_ABOVE; only for a field not already auto-applied) and
 * failed_check: a format check failed on the value (validators.ts: container check digit, reference shape, date, amount, weight, currency, the same value in two fields), or a completeness check on a scan: a critical single-value field of this type of document came back EMPTY (absent from the first read), so there is
 * no candidate to doubt; it is asked of the stronger model by name.
 * arabic_handwriting: NOT DETECTED today (no classifier for it); the trigger exists in the table and takes effect when a caller passes it.
 */
import { escalationModel, type Task, type Trigger } from '@marsa/platform';
import type { LayoutDoc } from '@marsa/kernel';
import { FIELD_CATALOGUE, type DocType, type FieldDef } from '@marsa/kernel';
import { dualReadPaths } from './dual-read.ts';
import { AUTO_APPLY_THRESHOLD, type FieldCandidate } from './postprocess.ts';
import { CHECK_PREFIX } from './validators.ts';

export const taskFor = (docType: string, layout: LayoutDoc): Task =>
  layout.source !== 'ocr' ? 'structure-digital' : docType === 'supplier_invoice' ? 'supplier-invoice-scan' : 'structure-scan';

/** The triggers that apply to ONE candidate. Empty: leave it alone. */
export function triggersOf(c: FieldCandidate, layout: LayoutDoc, extra: readonly Trigger[] = []): Trigger[] {
  // Any field with a hedged or low-confidence reading, critical or not (a reference or a line description misread is as wrong as a weight): a certain, clean one is left alone.
  // A failed format check (validators.ts) is a trigger even on a confident value and even when the value would not parse: the stronger model reads it again.
  const checkFailed = c.reasons.some((r) => r.startsWith(CHECK_PREFIX));
  if (!checkFailed && (c.norm === null || (c.confidence >= AUTO_APPLY_THRESHOLD && !c.reasons.some((r) => /^dual read disagrees/.test(r))))) return [];
  const t = new Set<Trigger>(extra);
  if (checkFailed) t.add('failed_check');
  for (const r of c.reasons) {
    if (/^model: |^unit from |^OCR confidence /.test(r)) t.add('low_confidence');
    else if (/^dual read (disagrees|could not read|found no value)/.test(r)) t.add('ocr_vision_conflict');
  }
  if (t.size && layout.noisyPages?.length && c.page !== null && layout.noisyPages.includes(c.page)) t.add('noisy_scan');
  return [...t];
}

/** Critical single-value fields of this document type that the first read left empty. Only a scan is checked: a text-layer document that lacks a field simply does not print it. */
export function absentCritical(docType: string, layout: LayoutDoc, candidates: FieldCandidate[]): string[] {
  if (layout.source !== 'ocr') return [];
  const have = new Set(candidates.filter((c) => c.raw.trim()).map((c) => c.path));
  return dualReadPaths(docType as DocType).filter((p) => (FIELD_CATALOGUE as Record<string, FieldDef>)[p]?.kind === 'scalar' && !have.has(p));
}

export interface EscalationPlan { model: string; paths: Map<string, Trigger[]>; absent: Map<string, Trigger[]> }

/** The model and the fields to ask it about, or null when nothing applies (no route, no trigger, no affected field). */
export function planEscalation(docType: string, layout: LayoutDoc, candidates: FieldCandidate[], env: NodeJS.ProcessEnv = process.env, extra: readonly Trigger[] = []): EscalationPlan | null {
  const task = taskFor(docType, layout);
  const paths = new Map<string, Trigger[]>();
  const absent = new Map<string, Trigger[]>();
  let model: string | null = null;
  for (const c of candidates) {
    const e = escalationModel(task, triggersOf(c, layout, extra), env);
    if (!e) continue;
    model = e.model;
    paths.set(c.path, e.because);
  }
  const miss = escalationModel(task, ['failed_check'], env);
  if (miss) for (const p of absentCritical(docType, layout, candidates)) { model = miss.model; absent.set(p, miss.because); }
  return model && (paths.size || absent.size) ? { model, paths, absent } : null;
}
