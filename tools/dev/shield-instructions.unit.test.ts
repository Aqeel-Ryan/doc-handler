// Name shield (decision 28; NAME-SHIELD.md 2.1): the gateway shields the task TEXT only, because the instructions are fixed text of ours. This test holds that: no name, address
// or domain of the fixture dictionary (the synthetic records the evals and replay tests shield with) appears in any instruction sent to a model.
import { describe, expect, it } from 'vitest';
import { PROMPTS } from './prompt-registry.ts';
import { FIXTURE_RECORDS } from '../../fixtures/shield/dictionary.ts';
import { foldKey } from '../../packages/llm/src/index.ts';

const r = FIXTURE_RECORDS;
const names = [...(r.customers ?? []), ...(r.partners ?? []), ...(r.parties ?? []), ...(r.persons ?? []), ...(r.ownCompany ?? [])].map((x) => x.name);
const words = (s: string) => ` ${foldKey(s).join(' ')} `;
/** Found and listed for the prompt round (do not add to this list without a reason): the plain-request prompt's own example ("ABC Trading") is also a customer of the
 * synthetic records. A listed name that is no longer in the prompt fails, so the list cannot go stale. */
const KNOWN: Record<string, string[]> = {};   // round 3.3: the plain-request example now uses placeholders (it named a fixture customer)

describe('no dictionary name in any instruction', () => {
  it('has instructions and names to check', () => { expect(PROMPTS.length).toBeGreaterThanOrEqual(12); expect(names.length).toBeGreaterThan(50); });
  it.each(PROMPTS.map((p) => [p.id, p] as const))('%s', (_id, p) => {
    const text = words(p.text);
    expect(names.filter((n) => text.includes(` ${foldKey(n).join(' ')} `)), p.id).toEqual(KNOWN[p.id] ?? []);
    expect([...(r.emails ?? []).map((e) => e.address), ...(r.ownDomains ?? [])].filter((e) => p.text.toLowerCase().includes(e.toLowerCase())), p.id).toEqual([]);
  });
});
