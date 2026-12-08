import { CARGO_FACT_KEYS, sameCargoFact, type CargoCheck, type CargoChecks, type CargoFacts } from '@spot/kernel/cargo';
import type { Flag } from './types.ts';

/**
 * THE CROSS-CHECK of the cargo facts (round 3.3, the owner's order: "where both agree the fact is shown; where they differ it goes to the person"; decisions 44a, 49, 60).
 *   - the model was not asked, failed, or was asked without the cargo fields (`model` null): there is only ONE reading, so nothing is shown as a fact; every fact the rules read
 *     becomes a "check this" item (why 'rules_only') for the person, like any other one-source fact (W3 review of round 3.3; no model call is added for it);
 *   - both read the fact and agree (units converted, figures within 1 percent): SHOWN, how 'agreed' (decision 44a: two readings agree, no review);
 *   - they differ, or only one of the two read it: NOT shown as a fact; it becomes a "check this" item for the person (confirm one reading, or remove it).
 * Never shown as a fact when unsure. Pure: no database, no model.
 */
export function mergeCargoFacts(rules: CargoFacts, model: CargoFacts | null): { facts: CargoFacts; checks: CargoChecks } {
  const facts: CargoFacts = {};
  const checks: CargoChecks = {};
  const put = <K extends keyof CargoFacts>(k: K, v: CargoFacts[K]) => { (facts as Record<string, unknown>)[k] = v; };
  const ask = (k: keyof CargoFacts, c: CargoCheck) => { (checks as Record<string, CargoCheck>)[k] = c; };
  for (const k of CARGO_FACT_KEYS) {
    const r = rules[k], m = model?.[k];
    if (r && m) {
      if (sameCargoFact(k, r as never, m as never)) put(k, { ...r, how: 'agreed' });
      else ask(k, { why: 'differ', model: { ...m, how: 'read_by_model' }, rules: { ...r, how: 'read_by_rules' } } as CargoCheck);
    } else if (m) ask(k, { why: 'model_only', model: { ...m, how: 'read_by_model' } } as CargoCheck);
    else if (r) ask(k, { why: 'rules_only', rules: { ...r, how: 'read_by_rules' } } as CargoCheck);
  }
  return { facts, checks };
}

/**
 * THE TWO FLAGS FOLLOW THE SAME RULE (round 4.0, the owner's order: "Dangerous-goods and temperature flags follow the same rule as the others: shown when model and rules agree, to the person when
 * they differ"). The rules' flag (enquiryFlags: "dangerous goods are mentioned", "temperature-controlled cargo is mentioned") is one reading; the model's grounded dangerous-goods or temperature fact
 * (groundModelCargo) is the other.
 *   - both read it: the flag is SHOWN as before (and the RFQ's dangerous-goods or reefer mark is set from it);
 *   - only one read it (the two readings differ), or the model was not asked, failed or gave no usable cargo part (`model` null): NOT shown as a flag; a check flag (`check_dangerous_goods`,
 *     `check_reefer`) tells the person which reading found it, and the RFQ's mark stays off until the person answers it.
 * Round 5.0 (the owner's order: "When the model and the rules disagree on dangerous goods or temperature, the person must answer on 'Check the request' before partners are asked"): an open check flag
 * BLOCKS partner requests (rfqReadiness, check `cargo_flag_answered`) until a person answers it on "Check the request" (answerCargoFlag: yes or no; a reefer with its temperature).
 * The check text names the rules' matched word or the model's values (UN numbers, classes, the temperature), never the customer's sentence. Every other flag passes through unchanged. Pure.
 */
export function mergeCargoFlags(rulesFlags: Flag[], model: CargoFacts | null): Flag[] {
  const out: Flag[] = [];
  const pairs = [
    { kind: 'dangerous_goods', check: 'check_dangerous_goods', what: 'dangerous goods', ask: 'dangerous goods or not', fact: model?.dangerous_goods ? dgWords(model.dangerous_goods.value) : null },
    { kind: 'reefer', check: 'check_reefer', what: 'a temperature for the cargo', ask: 'reefer with its temperature, or not', fact: model?.temperature ? tempWords(model.temperature.value, model.temperature.unit) : null },
  ] as const;
  for (const f of rulesFlags) if (!pairs.some((p) => p.kind === f.kind)) out.push(f);
  for (const p of pairs) {
    const r = rulesFlags.find((f) => f.kind === p.kind);
    if (r && p.fact !== null) { out.push(r); continue; }
    const tail = `Answer it on Check the request (${p.ask}): the partners are not asked until you do.`;
    if (r) {
      const word = /“([^”]*)”/.exec(r.text)?.[1];
      out.push({ kind: p.check, text: `Only the rules found ${p.what} in this mail${word ? ` (“${word}”)` : ''}; ${model ? 'the model’s reading did not' : 'there was no second reading to confirm it'}. ${tail}` });
    } else if (p.fact !== null) out.push({ kind: p.check, text: `Only the model found ${p.what} in this mail${p.fact ? ` (${p.fact})` : ''}; the rules did not. ${tail}` });
  }
  return out;
}
const dgWords = (v: { un: string[]; classes: string[] }): string => [...v.un.map((u) => `UN ${u}`), ...v.classes.map((c) => `class ${c}`)].join(', ');
const tempWords = (v: { min: number | null; max: number | null; mode: string }, unit: string | null): string => {
  const u = unit ? ` ${unit}` : '';
  if (v.min != null && v.max != null && v.min !== v.max) return `${v.min} to ${v.max}${u}`;
  if (v.min != null || v.max != null) return `${v.min ?? v.max}${u}`;
  return v.mode;
};
