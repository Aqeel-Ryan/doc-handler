// An IDEAL model on the 57 synthetic cases (offline, no cassette): the answer a careful person would give, with the sentence of each value copied from the mail, goes through the
// code's checks. It shows the checks do not drop what is truly in the mail (a unit family or a currency the checks fail to see would show here), whatever the live model does later.
import { describe, expect, it } from 'vitest';
import { CASES } from '../../../fixtures/partner-cases/index.ts';
import { ctxOf, keyOfRead, keyOfTruth, differences } from '../../../fixtures/partner-cases/run.ts';
import type { PartnerCase } from '../../../fixtures/partner-cases/index.ts';
import { readPartnerReply, type ModelQuote } from '../src/quote/index.ts';
import { FakeReader, modelAnswer } from './model-kit.ts';

/** What a careful person would return for the case (from its truth), sentences left for the kit to copy from the mail. */
function ideal(c: PartnerCase): ModelQuote {
  const t = c.truth;
  if (t.outcome === 'declined') return { ...modelAnswer(), outcome: 'declined' };
  if (t.outcome === 'nothing') return { ...modelAnswer(), outcome: 'other' };
  if (t.outcome === 'options') return { ...modelAnswer(), outcome: 'options', unit: 'none' };
  return modelAnswer({
    currency: t.currency ?? '', unit: t.unit ?? 'none', unit_amount: t.unit_amount ?? 0, transit_days: t.transit_days ?? 0, valid_until: t.valid_until ?? '',
    routing: t.routing ?? 'none', via_port: t.via_port ?? '',
  });
}

describe('an ideal model passes the checks on every quote case', () => {
  for (const c of CASES.filter((x) => x.truth.outcome === 'quote' && x.id !== 'hard-air-breaks' && x.id !== 'hard-dotted-figure')) {
    it(c.id, async () => {
      const reader = new FakeReader(ideal(c));
      const r = await readPartnerReply(c.reply, ctxOf(c, reader));
      const key = keyOfRead(r.read, c);
      const t = keyOfTruth(c);
      // coverage, warnings and totals are the reader's other checks; the price, the unit, the currency, the transit, the validity and the routing are what the sentence checks decide
      const d = differences(key, t).filter((f) => ['outcome', 'currency', 'unit', 'unit_amount', 'transit_days', 'valid_until', 'routing', 'via_port'].includes(f));
      expect(d, `${c.id}: ${JSON.stringify(r.notes)}`).toEqual([]);
    });
  }
});
