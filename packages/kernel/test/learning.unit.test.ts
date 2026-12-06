import { describe, expect, it } from 'vitest';
import { guardEntry, KIND_RULES, normalisePhrase, REVIEW_KINDS, SWITCHABLE_KINDS, WIRED_KINDS, type Facts } from '../src/index.ts';

describe('the exact-text key: normalisation, no fuzzy match', () => {
  it('case, accents, whitespace and punctuation give the same phrase; other words do not', () => {
    const same = ['Jebel Ali', 'jebel  ali', ' JEBEL ALI ', 'Jébel-Ali', 'Jebel Ali.'];
    expect(new Set(same.map(normalisePhrase)).size).toBe(1);
    expect(normalisePhrase('Jebel Alis')).not.toBe(normalisePhrase('Jebel Ali'));
    expect(normalisePhrase('Port of Jebel Ali')).not.toBe(normalisePhrase('Jebel Ali'));
  });
  it('Arabic: vowel marks, tatweel, alef forms and Arabic-Indic digits give the same phrase; Latin and Arabic stay different', () => {
    expect(normalisePhrase('جَبَل عَلي')).toBe(normalisePhrase('جبل علي'));
    expect(normalisePhrase('أبوظبي')).toBe(normalisePhrase('ابوظبي'));
    expect(normalisePhrase('ميناء ١٢٣')).toBe(normalisePhrase('ميناء 123'));
    expect(normalisePhrase('جبل علي')).not.toBe(normalisePhrase('Jebel Ali'));
    expect(normalisePhrase('   ')).toBe('');
  });
});

describe('what can ever be learned (the table in code)', () => {
  it('every review kind has a rule; price-bearing kinds, coverage, sanctions, Send, approval and image figures are never learnable and never graduate', () => {
    expect(Object.keys(KIND_RULES).sort()).toEqual([...REVIEW_KINDS].sort());
    for (const k of ['coverage', 'markup', 'option_choice', 'incomplete_ack', 'reply_option', 'quote_words', 'quote_figures', 'quote_by_hand', 'image_figures', 'sanctions_decision', 'send', 'customer_address'] as const) {
      expect(KIND_RULES[k], k).toMatchObject({ learnable: false, wired: false, threshold: null });
    }
  });
  it('the thresholds of plan 3.4, and the kinds that are wired', () => {
    expect(KIND_RULES.place.threshold).toBe(20);
    expect(KIND_RULES.customer_name.threshold).toBe(30);
    expect(KIND_RULES.customer_pick.threshold).toBe(30);
    expect(KIND_RULES.quote_words).toMatchObject({ learnable: false, wired: false, threshold: null });   // currency and unit of a partner's quote change the total: price-bearing (decision 19)
    expect(KIND_RULES.image_words.threshold).toBe(50);
    expect(KIND_RULES.second_lane.threshold).toBe(30);
    expect([...WIRED_KINDS].sort()).toEqual(['customer_name', 'customer_pick', 'image_words', 'place']);
    expect([...SWITCHABLE_KINDS].sort()).toEqual([...WIRED_KINDS].sort());
    expect(KIND_RULES.place.companyWide).toBe(true);
    for (const k of WIRED_KINDS.filter((x) => x !== 'place')) expect(KIND_RULES[k].companyWide).toBe(false);
    expect(KIND_RULES.customer_name.twoPerson && KIND_RULES.customer_pick.twoPerson).toBe(true);
    expect(KIND_RULES.place.twoPerson).toBe(false);
  });
});

describe('guardEntry: ONE function, every guard, a reason for each refusal', () => {
  const e = { id: 'e1', kind: 'place', state: 'learning' as const, streak: 3, streak_rfqs: ['r1', 'r2'], agreed_by: ['u1'], private_to: null as string | null };
  const f: Facts = { paused: false, userId: 'u1', coordinators: 2, text: 'jebel ali', resolves: true, rfqId: 'x'.repeat(8) };
  const ok = (over: Partial<typeof e> = {}, facts: Partial<Facts> = {}) => guardEntry({ ...e, ...over }, { ...f, ...facts });
  it('a ready entry passes (unless the blind check happens to fall on this RFQ)', () => {
    const r = ok();
    expect(r === null || r === 'blind').toBe(true);
  });
  it('each guard names its reason', () => {
    const facts = (rfqId: string) => ({ rfqId });
    // pick an RFQ id the blind check does not take
    let rfq = 'a'; for (let i = 0; guardEntry(e, { ...f, rfqId: rfq }) === 'blind'; i++) rfq = `r${i}`;
    const g = (over: Partial<typeof e> = {}, x: Partial<Facts> = {}) => guardEntry({ ...e, ...over }, { ...f, rfqId: rfq, ...x });
    expect(g()).toBeNull();
    expect(g({}, { userId: null })).toBe('system_actor');
    expect(g({ kind: 'coverage' })).toBe('not_learnable');
    expect(g({ kind: 'second_lane' })).toBe('not_learnable');
    expect(g({}, { paused: true })).toBe('paused');
    expect(g({ state: 'revoked' as never })).toBe('revoked');
    expect(g({}, { text: 'Jebel Ali only' })).toBe('limiting_words');
    expect(g({}, { text: 'ميناء جبل علي فقط' })).toBe('limiting_words');
    expect(g({ streak: 2 })).toBe('too_few');
    expect(g({ streak_rfqs: ['r1', 'r1'] })).toBe('too_few');
    expect(g({ kind: 'customer_name' })).toBe('two_person');
    expect(g({ kind: 'customer_name' }, { coordinators: 1 })).toBeNull();
    expect(g({ kind: 'customer_name', agreed_by: ['u1', 'u2'] })).toBeNull();
    expect(g({ private_to: 'u9' })).toBe('private');
    expect(g({ private_to: 'u1' })).toBeNull();
    expect(g({}, { resolves: false })).toBe('unresolved');
    expect(g({ state: 'trusted' as never, streak: 0, streak_rfqs: [] })).toBeNull();
    expect(facts('z')).toBeTruthy();
  });
});
