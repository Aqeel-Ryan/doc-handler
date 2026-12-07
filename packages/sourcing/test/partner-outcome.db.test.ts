import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chargeTypeOf, CHARGE_TYPES, DECLINE_REASONS, withChargeType } from '@spot/db';
import type { PartnerReplyRead } from '../src/contracts.ts';
import { readPartnerReply } from '../src/quote/read.ts';
import { correctQuote, declineReasonOf, enterQuoteByHand, recordPartnerReply, startSourcing, type ReplyDeps, type ReplyInput } from '../src/service/index.ts';
import { addPlaces, appDb, cleanup, FakeStore, fakeScanner, markSent, mkPartner, mkRfq, NOW, quoteRead, readerReturning, route, totalFor, withTenant, world, type World } from './service-kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];
const deps = (read: PartnerReplyRead): ReplyDeps => ({ readReply: readerReturning(read), store: new FakeStore(), scanner: fakeScanner, totalFor, reader: null, now: new Date(NOW.getTime() + 2 * 3_600_000) });
const input = (rfqId: string, partnerId: string, hash: string): ReplyInput => ({ rfqId, partnerId, from: 'rates@han.example', subject: 'Re: rate', body: `reply ${hash}`, messageId: `<${hash}@han.example>`, receivedAt: new Date(NOW.getTime() + 3_600_000), attachments: [] });

describe('a decline gets a reason code from the partner\'s own words, by rules', () => {
  it('the rules: capacity, route, cargo, no words, anything else', () => {
    expect(declineReasonOf('no space on that lane')).toBe('no_capacity');
    expect(declineReasonOf('Sorry, we are fully booked until January')).toBe('no_capacity');
    expect(declineReasonOf('We do not serve that route')).toBe('route_not_served');
    expect(declineReasonOf('we cannot cover Doha as a destination')).toBe('route_not_served');
    expect(declineReasonOf('dangerous goods: we do not accept this')).toBe('cargo_not_accepted');
    expect(declineReasonOf(null)).toBe('no_reason_given');
    expect(declineReasonOf('   ')).toBe('no_reason_given');
    expect(declineReasonOf('Our manager is away')).toBe('other');
    for (const r of DECLINE_REASONS) expect(['no_capacity', 'route_not_served', 'cargo_not_accepted', 'no_reason_given', 'other']).toContain(r.code);
  });

  it('is stored on the reply; a decline after a quote labels that partner\'s live quotes "withdrawn" and leaves their status alone', async () => {
    const w = await world(worlds);
    await as(w, async (tx: Tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const partner = await mkPartner(tx, { name: 'Han River', emails: ['rates@han.example'], routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
      await markSent(tx, drafted[0]!.messageId, NOW);
      const q = await recordPartnerReply(tx, input(rfq.id, partner, 'a1'), deps(quoteRead()));
      expect(q.outcome).toBe('quote');
      const dec = await recordPartnerReply(tx, input(rfq.id, partner, 'a2'), deps({ kind: 'declined', reason: 'no space on that lane', read_by: 'rules' }));
      expect((await tx.query(`SELECT outcome, decline_reason FROM partner_reply WHERE id = $1`, [dec.replyId])).rows[0]).toEqual({ outcome: 'declined', decline_reason: 'no_capacity' });
      expect((await tx.query(`SELECT decline_reason FROM partner_reply WHERE id = $1`, [q.replyId])).rows[0].decline_reason).toBeNull();
      expect((await tx.query(`SELECT status, outcome, reason_code FROM partner_quote WHERE id = $1`, [q.quoteId])).rows[0]).toEqual({ status: 'received', outcome: 'withdrawn', reason_code: 'partner_withdrew' });
    });
  });

  it('a decline with no words is no_reason_given', async () => {
    const w = await world(worlds);
    await as(w, async (tx: Tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const partner = await mkPartner(tx, { name: 'Han River', emails: ['rates@han.example'], routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
      await markSent(tx, drafted[0]!.messageId, NOW);
      const dec = await recordPartnerReply(tx, input(rfq.id, partner, 'b1'), deps({ kind: 'declined', reason: null, read_by: 'rules' }));
      expect((await tx.query(`SELECT decline_reason FROM partner_reply WHERE id = $1`, [dec.replyId])).rows[0].decline_reason).toBe('no_reason_given');
    });
  });
});

describe('charge types: rules on the partner\'s label, the label stays, unknown stays null', () => {
  it('recognises the usual labels', () => {
    expect(chargeTypeOf('THC')).toBe('thc');
    expect(chargeTypeOf('Terminal Handling Charges')).toBe('thc');
    expect(chargeTypeOf('BAF')).toBe('baf');
    expect(chargeTypeOf('Bunker surcharge')).toBe('baf');
    expect(chargeTypeOf('Documentation fee')).toBe('doc_fee');
    expect(chargeTypeOf('B/L fee')).toBe('doc_fee');
    expect(chargeTypeOf('Ocean freight')).toBe('ocean_freight');
    expect(chargeTypeOf('All-in')).toBe('all_in_freight');
    expect(chargeTypeOf('Peak season surcharge')).toBe('peak_season');
    expect(chargeTypeOf('D/O')).toBe('delivery_order');
    expect(chargeTypeOf('Something unusual')).toBeNull();
    expect(chargeTypeOf('')).toBeNull();
    expect(chargeTypeOf(null)).toBeNull();
    for (const c of CHARGE_TYPES) if (c.pattern) expect(() => new RegExp(c.pattern, 'i')).not.toThrow();
  });
  it('withChargeType adds the code beside the label, never replaces a code, never invents one', () => {
    expect(withChargeType({ label: 'THC', amount: 1 })).toEqual({ label: 'THC', amount: 1, charge_type: 'thc' });
    expect(withChargeType({ label: 'THC', charge_type: 'other' })).toEqual({ label: 'THC', charge_type: 'other' });
    expect(withChargeType({ label: 'Mystery fee' })).toEqual({ label: 'Mystery fee' });
  });
  it('a quote read with charge lines stores charge_type next to the partner\'s own label', async () => {
    const w = await world(worlds);
    await as(w, async (tx: Tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const partner = await mkPartner(tx, { name: 'Han River', emails: ['rates@han.example'], routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
      await markSent(tx, drafted[0]!.messageId, NOW);
      const read = quoteRead({ charges: [{ section: 'origin', label: 'THC', currency: 'USD', amount: 120, basis: 'per_container' }, { section: 'other', label: 'Mystery fee', currency: 'USD', amount: 5, basis: 'flat' }] });
      const r = await recordPartnerReply(tx, input(rfq.id, partner, 'c1'), deps(read));
      const charges = (await tx.query(`SELECT charges FROM partner_quote WHERE id = $1`, [r.quoteId])).rows[0].charges as Array<Record<string, unknown>>;
      expect(charges.find((c) => c.label === 'THC')).toMatchObject({ label: 'THC', charge_type: 'thc' });
      expect(charges.find((c) => c.label === 'Mystery fee')).not.toHaveProperty('charge_type');
    });
  });
});

describe('an unknown currency never breaks the transaction', () => {
  it('a partner mail read with the currency RMB is read as CNY (an unambiguous name); one the table does not know ("dollar", "XYZ") stays a reply that needs a person: no quote, no failed transaction', async () => {
    const w = await world(worlds);
    await as(w, async (tx: Tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const partner = await mkPartner(tx, { name: 'Han River', emails: ['rates@han.example'], routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
      await markSent(tx, drafted[0]!.messageId, NOW);
      const rmb = await recordPartnerReply(tx, input(rfq.id, partner, 'd0'), deps(quoteRead({ currency: 'RMB' })));
      expect(rmb.outcome).toBe('quote');
      expect((await tx.query(`SELECT trim(currency) AS currency FROM partner_quote WHERE id = $1`, [rmb.quoteId])).rows[0].currency).toBe('CNY');
      for (const [i, bad] of ['dollar', 'XYZ'].entries()) {
        const r = await recordPartnerReply(tx, input(rfq.id, partner, `d1${i}`), deps(quoteRead({ currency: bad })));
        expect(r.outcome, bad).toBe('nothing');
        expect(r.quoteId).toBeNull();
        expect((await tx.query(`SELECT note FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0].note, bad).toMatch(/currency/i);
      }
      expect((await tx.query(`SELECT count(*)::int AS n FROM partner_quote WHERE rfq_id = $1`, [rfq.id])).rows[0].n).toBe(1);
      // decision 64: a model-read '$' is USD
      const usd = await recordPartnerReply(tx, input(rfq.id, partner, 'd3'), deps(quoteRead({ currency: '$' })));
      expect(usd.outcome).toBe('quote');
      expect((await tx.query(`SELECT trim(currency) AS currency FROM partner_quote WHERE id = $1`, [usd.quoteId])).rows[0].currency).toBe('USD');
      // the same transaction goes on: a known currency is stored
      const ok = await recordPartnerReply(tx, input(rfq.id, partner, 'd2'), deps(quoteRead({ currency: 'XOF' })));
      expect(ok.outcome).toBe('quote');
    });
  });
  it('decision 64: a partner mail with a bare "$" is stored as USD with the word it was assumed from; a person setting the currency takes the mark away', async () => {
    const w = await world(worlds);
    await as(w, async (tx: Tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const partner = await mkPartner(tx, { name: 'Han River', emails: ['rates@han.example'], routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
      await markSent(tx, drafted[0]!.messageId, NOW);
      const r = await recordPartnerReply(tx, { ...input(rfq.id, partner, 'usd1'), body: 'Dear colleague,\nOur rate $1,450 per 40HC, direct.\nValid until 31 Dec 2026.' }, { ...deps(null), readReply: readPartnerReply });
      expect(r.outcome).toBe('quote');
      const row = (await tx.query(`SELECT trim(currency) AS currency, evidence FROM partner_quote WHERE id = $1`, [r.quoteId])).rows[0];
      expect(row.currency).toBe('USD');
      expect(row.evidence.currency_assumed).toBe('$');
      await correctQuote(tx, `user:${w.user}`, r.quoteId!, { currency: 'SGD' }, { totalFor });
      const after = (await tx.query(`SELECT trim(currency) AS currency, evidence FROM partner_quote WHERE id = $1`, [r.quoteId])).rows[0];
      expect(after.currency).toBe('SGD');
      expect(after.evidence.currency_assumed).toBeUndefined();
    });
  });
  it('a typed quote in an unambiguous name (RMB) is stored as CNY; one with a currency that is ruled out ("dollar", "XYZ") is refused; a typed "$" is USD (decision 64) with a plain reason (400)', async () => {
    const w = await world(worlds);
    await as(w, async (tx: Tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const partner = await mkPartner(tx, { name: 'Han River', routes: [route('CN', 'QA')] });
      expect((await tx.query(`SELECT trim(currency) AS currency FROM partner_quote WHERE id = $1`, [(await enterQuoteByHand(tx, `user:${w.user}`, rfq.id, partner, { currency: '$', unit_amount: 90, unit: 'per_container' } as never, { totalFor })).quoteId])).rows[0].currency).toBe('USD');
      for (const bad of ['dollar', 'XYZ']) await expect(enterQuoteByHand(tx, `user:${w.user}`, rfq.id, partner, { currency: bad, unit_amount: 100, unit: 'per_container' } as never, { totalFor }), bad).rejects.toMatchObject({ code: 'invalid' });
      const ok = await enterQuoteByHand(tx, `user:${w.user}`, rfq.id, partner, { currency: 'RMB', unit_amount: 100, unit: 'per_container' } as never, { totalFor });
      expect((await tx.query(`SELECT trim(currency) AS currency FROM partner_quote WHERE id = $1`, [ok.quoteId])).rows[0].currency).toBe('CNY');
    });
  });
});
