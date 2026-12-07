import { CARGO_FACT_KEYS, sameCargoFact, type CargoCheck, type CargoChecks, type CargoFacts } from '@spot/kernel/cargo';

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
