import type { Tx } from '@spot/db';
import { addTimeline, audit, recordFieldSources, recordReview } from '@spot/kernel';
import { CARGO_CHECKS_KEY, CARGO_FACT_KEYS, cleanCargoChecks, cleanCargoFacts, clipEvidence, containerTypeOf, hasSetTemperature, isReeferBox, type CargoChecks, type CargoFactKey, type CargoFacts, type TempUnit } from '@spot/kernel/cargo';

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

/**
 * THE DANGEROUS-GOODS AND TEMPERATURE CHECKS (round 5.0, the owner's order: "When the model and the rules disagree on dangerous goods or temperature, the person must answer on 'Check the request'
 * before partners are asked"; decisions 5, 49, 60). The read left a `check_dangerous_goods` / `check_reefer` flag on `rfq.flags` (mergeCargoFlags: only one of the two readings found it). While one is
 * open, partner requests are refused (rfqReadiness: fields `cargo_dangerous_goods`, `cargo_reefer`; check `cargo_flag_answered`). The person answers it once:
 *   - dangerous goods yes / no: sets `rfq.dangerous_goods`; on "no" a dangerous-goods fact or "check this" item of that RFQ goes too (the partner text then says nothing of it); on "yes" the UN numbers
 *     the readings found stay a "check this" item of their own (decision 49: a figure is kept only when a person keeps a reading);
 *   - reefer yes, WITH the temperature (a figure, or a range, in C or F) / no: sets `rfq.reefer`; "yes" writes the temperature as the RFQ's fact (the person's own, `typed`, or `confirmed_by_person` with
 *     the customer's sentence when a reading said the same) and ends the temperature "check this" item; "no" removes the temperature fact and its item.
 * The check flag leaves `rfq.flags`; on "yes" the settled flag takes its place. Each answer: one review row (kind cargo_fact, log only), one timeline and one audit entry. Arithmetic only, no advice.
 */
export const CARGO_FLAG_CHECKS = ['check_dangerous_goods', 'check_reefer'] as const;
export type CargoFlagCheck = (typeof CARGO_FLAG_CHECKS)[number];
/** The open dangerous-goods and temperature checks in a stored `rfq.flags` value (anything else is ignored). */
export function openCargoFlagChecks(raw: unknown): Array<{ kind: CargoFlagCheck; text: string; why: 'rules_only' | 'model_only' }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ kind: CargoFlagCheck; text: string; why: 'rules_only' | 'model_only' }> = [];
  for (const f of raw) {
    const kind = (f as { kind?: unknown })?.kind;
    if (typeof kind !== 'string' || !(CARGO_FLAG_CHECKS as readonly string[]).includes(kind) || out.some((x) => x.kind === kind)) continue;
    const text = String((f as { text?: unknown }).text ?? '');
    out.push({ kind: kind as CargoFlagCheck, text, why: /^Only the model/.test(text) ? 'model_only' : 'rules_only' });
  }
  return out;
}

/**
 * ROUND 6.4 (decision 72): a lane whose container is a reefer needs its SET temperature before any partner is asked. When it has none, the same temperature question the checks use is open, with its own
 * sentence (REEFER_BOX_ASK): the person answers it in the same place. It is worked out each time from the lanes and the cargo facts (nothing is stored for it), so it cannot go stale: change the container
 * type and it is gone. The question has no "not a reefer" answer here: if the container is not a reefer, the container type is what to change.
 */
export const REEFER_BOX_ASK = 'The container is a reefer: give its set temperature.';
export function reeferBoxNeedsTemperature(lanes: ReadonlyArray<{ equipment?: unknown }>, cargoFacts: unknown): boolean {
  return lanes.some((l) => isReeferBox(containerTypeOf(l.equipment))) && !hasSetTemperature(cleanCargoFacts(cargoFacts));
}
/** The stored flags, plus the derived temperature question when it applies and the stored flags do not already ask one. */
export function withReeferBoxFlag<F extends { kind: string; text: string }>(flags: ReadonlyArray<F> | null | undefined, lanes: ReadonlyArray<{ equipment?: unknown }>, cargoFacts: unknown): Array<F | { kind: 'check_reefer'; text: string }> {
  const out: Array<F | { kind: 'check_reefer'; text: string }> = [...(flags ?? [])];
  if (!out.some((f) => f.kind === 'check_reefer') && reeferBoxNeedsTemperature(lanes, cargoFacts)) out.push({ kind: 'check_reefer', text: REEFER_BOX_ASK });
  return out;
}

export type CargoFlagAnswer =
  | { kind: 'dangerous_goods'; yes: boolean }
  | { kind: 'reefer'; yes: false }
  | { kind: 'reefer'; yes: true; temperature: { min: number | null; max: number | null; unit: TempUnit } };
export class CargoFlagError extends Error { constructor(readonly code: 'not_open' | 'temperature_needed', message: string) { super(message); } }

/** The temperature a person gives with "reefer": at least one figure, each between -100 and 100, the lower first. Null when it is not usable. */
export function cleanAnsweredTemperature(t: { min: number | null; max: number | null; unit: TempUnit } | null | undefined): { min: number | null; max: number | null; unit: TempUnit } | null {
  if (!t || (t.unit !== 'C' && t.unit !== 'F')) return null;
  const ok = (n: number | null) => n === null || (typeof n === 'number' && Number.isFinite(n) && n >= -100 && n <= 100);
  if (!ok(t.min) || !ok(t.max) || (t.min === null && t.max === null)) return null;
  const [min, max] = t.min !== null && t.max !== null && t.min > t.max ? [t.max, t.min] : [t.min, t.max];
  return { min, max, unit: t.unit };
}
const tempText = (t: { min: number | null; max: number | null; unit: TempUnit }) =>
  t.min !== null && t.max !== null && t.min !== t.max ? `${t.min} to ${t.max} °${t.unit}` : `${t.min ?? t.max} °${t.unit}`;

/** The person answers an open dangerous-goods or temperature check. Refused (`not_open`) when there is none for that kind; a reefer "yes" without a usable temperature is refused (`temperature_needed`). */
export async function answerCargoFlag(tx: Tx, a: CargoFlagAnswer & { rfqId: string; actor: string }): Promise<{ ok: true }> {
  const r = (await tx.query(`SELECT flags, cargo_facts, customer_id FROM rfq WHERE id = $1 FOR UPDATE`, [a.rfqId])).rows[0];
  const check = `check_${a.kind}` as CargoFlagCheck;
  let open = r ? openCargoFlagChecks(r.flags).find((c) => c.kind === check) : undefined;
  // round 6.4: a reefer container with no set temperature is an open temperature question too (derived, not stored); only "yes, with its temperature" answers it
  if (r && !open && a.kind === 'reefer' && a.yes) {
    const lanes = (await tx.query(`SELECT equipment FROM rfq_lane WHERE rfq_id = $1`, [a.rfqId])).rows;
    if (reeferBoxNeedsTemperature(lanes, r.cargo_facts)) open = { kind: 'check_reefer', text: REEFER_BOX_ASK, why: 'rules_only' };
  }
  if (!r || !open) throw new CargoFlagError('not_open', a.kind === 'dangerous_goods' ? 'There is no dangerous-goods question open on this RFQ.' : 'There is no temperature question open on this RFQ.');
  const temp = a.kind === 'reefer' && a.yes ? cleanAnsweredTemperature(a.temperature) : null;
  if (a.kind === 'reefer' && a.yes && !temp) throw new CargoFlagError('temperature_needed', 'Give the temperature for the reefer: a figure, or the lowest and highest, in C or F (between -100 and 100).');
  const settled = a.yes ? [{ kind: a.kind, text: a.kind === 'dangerous_goods'
    ? 'Dangerous goods: a person confirmed it. The partner requests say so; acceptance, rates and documents differ.'
    : `Temperature controlled (${tempText(temp!)}): a person confirmed it. The partner requests say so.` }] : [];
  const flags = [...(Array.isArray(r.flags) ? r.flags : []).filter((f: { kind?: unknown }) => f?.kind !== check && f?.kind !== a.kind), ...settled];
  const column = a.kind === 'dangerous_goods' ? 'dangerous_goods' : 'reefer';
  await tx.query(`UPDATE rfq SET flags = $2::jsonb, ${column} = $3, updated_at = now() WHERE id = $1`, [a.rfqId, JSON.stringify(flags), a.yes]);

  // the cargo fact that goes with it (decision 49): a "no" takes the fact and its "check this" item off; a reefer "yes" writes the person's temperature
  const factKey: CargoFactKey = a.kind === 'dangerous_goods' ? 'dangerous_goods' : 'temperature';
  const facts: Record<string, unknown> = { ...((r.cargo_facts ?? {}) as Record<string, unknown>) };
  const checks = cleanCargoChecks(r.cargo_facts);
  const item = checks[factKey];
  let factHow: 'typed' | 'confirmed_by_person' | null = null;
  if (!a.yes || temp) {
    delete facts[factKey];
    const rest = { ...checks }; delete rest[factKey];
    if (Object.keys(rest).length) facts[CARGO_CHECKS_KEY] = rest; else delete facts[CARGO_CHECKS_KEY];
  }
  if (temp) {
    const same = [item?.model, item?.rules].find((x) => x && (x as { value: { min: number | null; max: number | null } }).value.min === temp.min && (x as { value: { max: number | null } }).value.max === temp.max && (x as { unit: unknown }).unit === temp.unit) as { evidence: string } | undefined;
    factHow = same ? 'confirmed_by_person' : 'typed';
    facts.temperature = { value: { min: temp.min, max: temp.max, mode: temp.min !== null && temp.max !== null && temp.min !== temp.max ? 'range' : 'controlled' }, unit: temp.unit, evidence: same ? clipEvidence(same.evidence) : '', how: factHow };
  }
  if (!a.yes || temp) await tx.query(`UPDATE rfq SET cargo_facts = $2::jsonb WHERE id = $1`, [a.rfqId, JSON.stringify(facts)]);

  await recordFieldSources(tx, { rfqId: a.rfqId, fields: [column], how: 'confirmed_by_person', actor: a.actor });
  if (factHow) await recordFieldSources(tx, { rfqId: a.rfqId, fields: ['cargo_temperature'], how: factHow, actor: a.actor });
  const answer = { yes: a.yes, ...(temp ? { temperature: temp } : {}) };
  await addTimeline(tx, { rfqId: a.rfqId, actor: a.actor, kind: 'cargo.flag_answered', data: { kind: a.kind, ...answer } });
  await audit(tx, { actor: a.actor, action: 'rfq.cargo_flag_answered', entity: 'rfq', entityId: a.rfqId, data: { kind: a.kind, why: open.why, ...answer } });
  await recordReview(tx, {
    kind: 'cargo_fact', actor: a.actor, field: factKey, rfqId: a.rfqId, ctx: r.customer_id ? { type: 'customer', id: r.customer_id as string } : null,
    systemAnswer: { why: open.why, found: true }, personAnswer: answer, agreed: null, evidence: null,   // the customer's sentence is not copied into the review log
  });
  return { ok: true };
}
