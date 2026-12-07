import type { Tx } from '@spot/db';
import { addTimeline, audit, recordFieldSources, recordReview } from '@spot/kernel';
import { CARGO_CHECKS_KEY, CARGO_FACT_KEYS, cleanCargoChecks, cleanCargoFacts, clipEvidence, type CargoChecks, type CargoFactKey, type CargoFacts } from '@spot/kernel/cargo';

/**
 * "CHECK THIS" for the cargo facts (round 3.3, the owner's order; decisions 43, 44a, 49, 60). A fact the enquiry model and the rules did not agree on (they differ, or only one of the two read it) is
 * never shown as a fact: it waits under `rfq.cargo_facts.to_check` until a person, in the right pane's "Check the request" step, confirms one reading (it becomes the fact, `confirmed_by_person`)
 * or removes the item. Asked once per RFQ (decision 43): an answered item is gone. Each answer is one review row (kind cargo_fact; log only, never learned), one timeline and one audit entry.
 * Arithmetic only, nothing about price, no advice (decision 49).
 */

/** The column must stay under its size cap (migration 0060: 6,000 bytes): the checks' sentences are cut shorter first, then the checks are left out (the facts are never cut). */
const COLUMN_BYTES = 5600;
export function cargoFactsColumn(facts: CargoFacts, checks: CargoChecks): object {
  const f = cleanCargoFacts(facts);
  const c = cleanCargoChecks({ [CARGO_CHECKS_KEY]: checks });
  if (!Object.keys(c).length) return f;
  const fits = (x: unknown) => Buffer.byteLength(JSON.stringify(x), 'utf8') <= COLUMN_BYTES;
  const full = { ...f, [CARGO_CHECKS_KEY]: c };
  if (fits(full)) return full;
  const short = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, {
    ...v, ...(v.model ? { model: { ...v.model, evidence: clipEvidence(v.model.evidence).slice(0, 100) } } : {}), ...(v.rules ? { rules: { ...v.rules, evidence: clipEvidence(v.rules.evidence).slice(0, 100) } } : {}),
  }]));
  const cut = { ...f, [CARGO_CHECKS_KEY]: short };
  return fits(cut) ? cut : f;
}

export class CargoCheckError extends Error { constructor(readonly code: 'not_found' | 'no_reading', message: string) { super(message); } }

/** One check item for the screen: the reason, and each reading with the customer's sentence. */
export interface CargoCheckView { key: CargoFactKey; why: 'differ' | 'model_only' | 'rules_only'; readings: Array<{ source: 'model' | 'rules'; fact: NonNullable<CargoFacts[CargoFactKey]> }> }
export function cargoCheckViews(raw: unknown): CargoCheckView[] {
  const c = cleanCargoChecks(raw);
  return CARGO_FACT_KEYS.filter((k) => c[k]).map((k) => {
    const x = c[k]!;
    const readings: CargoCheckView['readings'] = [];
    if (x.model) readings.push({ source: 'model', fact: x.model as NonNullable<CargoFacts[CargoFactKey]> });
    if (x.rules) readings.push({ source: 'rules', fact: x.rules as NonNullable<CargoFacts[CargoFactKey]> });
    return { key: k, why: x.why, readings };
  });
}

const valueOf = (f: { value: unknown; unit: unknown } | undefined) => (f ? { value: f.value, unit: f.unit } : null);

async function load(tx: Tx, rfqId: string, key: CargoFactKey) {
  const r = (await tx.query(`SELECT cargo_facts, customer_id FROM rfq WHERE id = $1 FOR UPDATE`, [rfqId])).rows[0];
  const check = cleanCargoChecks(r?.cargo_facts)[key];
  if (!r || !check) throw new CargoCheckError('not_found', 'There is nothing to check for this detail.');
  return { check, customerId: (r.customer_id as string | null) ?? null };
}

/** The person confirms one reading of a fact: it becomes the RFQ's fact (`confirmed_by_person`) and the item is gone. */
export async function confirmCargoCheck(tx: Tx, a: { rfqId: string; key: CargoFactKey; source: 'model' | 'rules'; actor: string }): Promise<{ ok: true }> {
  const { check, customerId } = await load(tx, a.rfqId, a.key);
  const reading = a.source === 'model' ? check.model : check.rules;
  if (!reading) throw new CargoCheckError('no_reading', 'That reading is not there to confirm.');
  const fact = { ...reading, how: 'confirmed_by_person' as const };
  await tx.query(
    `UPDATE rfq SET cargo_facts = jsonb_set(cargo_facts #- ARRAY[$2::text, $3::text], ARRAY[$3::text], $4::jsonb), updated_at = now() WHERE id = $1`,
    [a.rfqId, CARGO_CHECKS_KEY, a.key, JSON.stringify(fact)]);
  await tx.query(`UPDATE rfq SET cargo_facts = cargo_facts - $2::text WHERE id = $1 AND cargo_facts -> $2::text = '{}'::jsonb`, [a.rfqId, CARGO_CHECKS_KEY]);
  await recordFieldSources(tx, { rfqId: a.rfqId, fields: [`cargo_${a.key}`], how: 'confirmed_by_person', actor: a.actor, evidence: fact.evidence });
  await addTimeline(tx, { rfqId: a.rfqId, actor: a.actor, kind: 'cargo.check_confirmed', data: { key: a.key, source: a.source } });
  await audit(tx, { actor: a.actor, action: 'rfq.cargo_check_confirmed', entity: 'rfq', entityId: a.rfqId, data: { key: a.key, source: a.source, why: check.why } });
  await recordReview(tx, {
    kind: 'cargo_fact', actor: a.actor, field: a.key, rfqId: a.rfqId, ctx: customerId ? { type: 'customer', id: customerId } : null,
    systemAnswer: { why: check.why, model: valueOf(check.model), rules: valueOf(check.rules) }, personAnswer: { kept: a.source, ...valueOf(reading)! }, agreed: null, evidence: fact.evidence,
  });
  return { ok: true };
}

/** The person removes the item: no reading becomes a fact. */
export async function removeCargoCheck(tx: Tx, a: { rfqId: string; key: CargoFactKey; actor: string }): Promise<{ ok: true }> {
  const { check, customerId } = await load(tx, a.rfqId, a.key);
  await tx.query(`UPDATE rfq SET cargo_facts = cargo_facts #- ARRAY[$2::text, $3::text], updated_at = now() WHERE id = $1`, [a.rfqId, CARGO_CHECKS_KEY, a.key]);
  await tx.query(`UPDATE rfq SET cargo_facts = cargo_facts - $2::text WHERE id = $1 AND cargo_facts -> $2::text = '{}'::jsonb`, [a.rfqId, CARGO_CHECKS_KEY]);
  await recordFieldSources(tx, { rfqId: a.rfqId, fields: [`cargo_${a.key}`], how: 'typed', actor: a.actor, evidence: 'removed by a person' });
  await addTimeline(tx, { rfqId: a.rfqId, actor: a.actor, kind: 'cargo.check_removed', data: { key: a.key } });
  await audit(tx, { actor: a.actor, action: 'rfq.cargo_check_removed', entity: 'rfq', entityId: a.rfqId, data: { key: a.key, why: check.why } });
  await recordReview(tx, {
    kind: 'cargo_fact', actor: a.actor, field: a.key, rfqId: a.rfqId, ctx: customerId ? { type: 'customer', id: customerId } : null,
    systemAnswer: { why: check.why, model: valueOf(check.model), rules: valueOf(check.rules) }, personAnswer: 'removed', agreed: false, evidence: null,   // nothing was kept: the customer's sentence is not copied into the review log (W3 review of round 3.3)
  });
  return { ok: true };
}
