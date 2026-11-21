/**
 * Per-field escalation (model routing, docs/guides/model-routing.md). After the first read (and, for a scan, the vision cross-check), each field is
 * looked at on its own: which routing triggers apply to it? Only those fields go to the task's escalation model, never the whole document or shipment.
 * The existing second-read rule decides what is ACCEPTED: the stronger model must read the same normalised value and cite it verbatim; anything
 * else stays held exactly as before. The model is logged per field (extracted_field.read_model, escalated_because).
 *
 * Triggers recognised here: low_confidence (the model hedged, or OCR confidence was low on the cited text), ocr_vision_conflict (the vision
 * cross-check disagreed or could not read it), noisy_scan (the page measured above NOISY_ABOVE; only for a field not already auto-applied) and
 * failed_check is reserved for value checks that run on candidates (none do today: container check digits and weights run later, as verifiers, on stored rows).
 * arabic_handwriting: NOT DETECTED today (no classifier for it); the trigger exists in the table and takes effect when a caller passes it.
 */
import { escalationModel, type Task, type Trigger } from '@marsa/platform';
import type { LayoutDoc } from '@marsa/kernel';
import { AUTO_APPLY_THRESHOLD, type FieldCandidate } from './postprocess.ts';

export const taskFor = (docType: string, layout: LayoutDoc): Task =>
  layout.source !== 'ocr' ? 'structure-digital' : docType === 'supplier_invoice' ? 'supplier-invoice-scan' : 'structure-scan';

/** The triggers that apply to ONE candidate. Empty: leave it alone. */
export function triggersOf(c: FieldCandidate, layout: LayoutDoc, extra: readonly Trigger[] = []): Trigger[] {
  if (!c.critical || c.norm === null || c.confidence >= AUTO_APPLY_THRESHOLD && !c.reasons.some((r) => /^dual read disagrees/.test(r))) return [];
  const t = new Set<Trigger>(extra);
  for (const r of c.reasons) {
    if (/^model: |^unit from |^OCR confidence /.test(r)) t.add('low_confidence');
    else if (/^dual read (disagrees|could not read|found no value)/.test(r)) t.add('ocr_vision_conflict');
  }
  if (t.size && layout.noisyPages?.length && c.page !== null && layout.noisyPages.includes(c.page)) t.add('noisy_scan');
  return [...t];
}

export interface EscalationPlan { model: string; paths: Map<string, Trigger[]> }

/** The model and the fields to ask it about, or null when nothing applies (no route, no trigger, no affected field). */
export function planEscalation(docType: string, layout: LayoutDoc, candidates: FieldCandidate[], env: NodeJS.ProcessEnv = process.env, extra: readonly Trigger[] = []): EscalationPlan | null {
  const task = taskFor(docType, layout);
  const paths = new Map<string, Trigger[]>();
  let model: string | null = null;
  for (const c of candidates) {
    const e = escalationModel(task, triggersOf(c, layout, extra), env);
    if (!e) continue;
    model = e.model;
    paths.set(c.path, e.because);
  }
  return model && paths.size ? { model, paths } : null;
}
