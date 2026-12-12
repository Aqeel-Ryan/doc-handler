import { describe, expect, it } from 'vitest';
import { ONBOARDING } from '../../../packages/kernel/src/onboarding';
import { ONBOARDING_TEXT, UNSURE_ID, UNSURE_LABEL } from '../lib/onboarding';

/** Round 6.3: the words of the interview (web) and the settings each answer sets (kernel) are one list: same questions, same answers, same order. Aqeel's dress and the plain page read this one list. */
describe('the onboarding questions have words for every question and answer, and nothing else', () => {
  for (const role of ['admin', 'owner'] as const) {
    it(`${role}: the same question ids, kinds and answer ids as the server's table, in the same order`, () => {
      const server = ONBOARDING[role].map((q) => ({ id: q.id, kind: q.kind, options: q.kind === 'choice' ? q.options.map((o) => o.id) : [] }));
      const words = ONBOARDING_TEXT[role].map((q) => ({ id: q.id, kind: q.kind, options: q.options.map((o) => o.id) }));
      expect(words).toEqual(server);
    });
  }
  it('both: the Admin\'s words then the Owner\'s, the same as the server\'s two sets in a row', () => {
    const server = [...ONBOARDING.admin, ...ONBOARDING.owner].map((q) => q.id);
    expect(ONBOARDING_TEXT.both.map((q) => q.id)).toEqual(server);
  });
  it('every question and answer has words, and "not sure" is the one shared answer that saves nothing', () => {
    for (const role of ['admin', 'owner'] as const) for (const q of ONBOARDING_TEXT[role]) {
      expect(q.text.length, q.id).toBeGreaterThan(10);
      for (const o of q.options) { expect(o.label.length, o.id).toBeGreaterThan(1); expect(o.id).not.toBe(UNSURE_ID); }
    }
    expect(UNSURE_LABEL).toBe('Not sure, leave it off');
  });
});
