import { describe, expect, it } from 'vitest';
import { CONFIRMABLE_FIELDS, DEPENDENCY_MAP, FIELD_IDS, FIELD_OF_REVIEW_KIND, NEVER_CARRIED, closureOf, factsOf, independent, isNeverCarried, mapProblems, textHash } from '../src/confirmations.ts';
import { REVIEW_KINDS } from '../src/review-log.ts';

describe('the dependency map (decision 44c)', () => {
  it('is a graph that ends: every dependency exists and nothing rests on itself', () => { expect(mapProblems()).toEqual([]); });
  it('holds every confirmable field: each review kind that confirms something is placed in it, and each confirmation of the map has a review kind', () => {
    for (const k of REVIEW_KINDS) { const f = FIELD_OF_REVIEW_KIND[k]; if (f) expect(FIELD_IDS, k).toContain(f); }
    const used = new Set(Object.values(FIELD_OF_REVIEW_KIND).filter(Boolean));
    used.add('approval');   // a manager's approval has no review hook (R22/R23 are not built, docs/records/REVIEW-LOG.md); it is in the map so it can never be carried
    for (const f of CONFIRMABLE_FIELDS) expect(used.has(f), `${f} has no review kind`).toBe(true);
  });
  it('lists as never carried exactly what the owner excluded: Send, sanctions, approval, price, an image number', () => {
    expect([...NEVER_CARRIED].sort()).toEqual(['approval', 'image_fields', 'incomplete_ack', 'markup', 'option_choice', 'partner_image_figures', 'sanctions_decision', 'send']);
    for (const f of NEVER_CARRIED) expect(isNeverCarried(f)).toBe(true);
    expect(isNeverCarried('coverage')).toBe(false);
    expect(isNeverCarried('origin')).toBe(true);   // a fact is not a confirmation: nothing is remembered under it
  });
  it('computes the closure: a changed destination asks the places, the coverage and the second lane again, and not the customer\'s name or address', () => {
    const c = closureOf(['destination']);
    expect(c.confirmations).toEqual(expect.arrayContaining(['place', 'coverage', 'second_lane']));
    for (const stands of ['customer_name', 'customer_address', 'customer_pick', 'duplicate_hold']) expect(c.confirmations).not.toContain(stands);
    expect(c.standing).toEqual(expect.arrayContaining(['customer_name', 'customer_address']));
    expect(c.artifacts).toEqual(expect.arrayContaining(['partner_requests', 'partner_quotes', 'comparison', 'quotation']));
    expect(c.confirmations).toEqual(expect.arrayContaining(['option_choice', 'incomplete_ack', 'markup', 'approval']));   // price work is made again by a person, never carried
  });
  it('a changed container count asks the partners again and no confirmation about places or coverage', () => {
    const c = closureOf(['equipment']);
    expect(c.artifacts).toEqual(expect.arrayContaining(['partner_requests', 'partner_quotes']));
    for (const stands of ['place', 'coverage', 'second_lane']) expect(c.confirmations).not.toContain(stands);
  });
  it('a changed ready date or Incoterm touches no place or coverage; an Incoterm reaches the quotation', () => {
    expect(closureOf(['ready_date']).confirmations).not.toContain('coverage');
    expect(closureOf(['incoterm']).artifacts).toContain('quotation');
  });
  it('the closure is transitive and its changed facts are not counted as dependents', () => {
    const c = closureOf(['origin']);
    expect(c.changed).toEqual(['origin']);
    expect(c.confirmations).not.toContain('origin');
    expect(closureOf(['nonsense'])).toMatchObject({ changed: [], confirmations: [], artifacts: [] });
  });
  it('maps the names a customer\'s revision and an RFQ edit use onto facts', () => {
    expect(factsOf(['containers', 'weight_kg', 'volume_cbm', 'transshipment_pref', 'goods', 'unknown'])).toEqual(['equipment', 'weight', 'volume', 'transshipment', 'goods']);
    expect(Object.keys(DEPENDENCY_MAP).length).toBeGreaterThan(25);
  });
});

describe('what counts as the same words, and as independent sources', () => {
  it('the same words are the same whatever the case and spacing; any other words are not', () => {
    expect(textHash('Port to  port')).toBe(textHash(' port to port '));
    expect(textHash('Port to port')).not.toBe(textHash('Port to port, haulage extra'));
  });
  it('different mails from different parties are independent; two readings of one mail, one party, or a source with no mail are not', () => {
    expect(independent({ mailKey: 'a', party: 'buyer@x.test' }, { mailKey: 'b', party: 'partner:1' })).toBe(true);
    expect(independent({ mailKey: 'a', party: 'buyer@x.test' }, { mailKey: 'a', party: 'partner:1' })).toBe(false);
    expect(independent({ mailKey: 'a', party: 'Same@x.test' }, { mailKey: 'b', party: 'same@x.test' })).toBe(false);
    expect(independent({ mailKey: null, party: 'p' }, { mailKey: 'b', party: 'q' })).toBe(false);
    expect(independent({ mailKey: 'a', party: null }, { mailKey: 'b', party: 'q' })).toBe(false);
  });
});
