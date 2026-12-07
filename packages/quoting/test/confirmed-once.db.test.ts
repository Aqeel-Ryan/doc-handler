import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '@spot/db';
import { carryLaneReview, endConfirmation, findCarry, invalidateFor, isBlocked, listAutoConfirmations, NeverCarried, NEVER_CARRIED, rememberConfirmation, reviewAccuracy, undoConfirmation } from '@spot/kernel';
import { addSecondLane, answerReview, pickCustomer, removeSecondLane, updateLane } from '@spot/intake/service';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { mailHashOf } from '@spot/sourcing/service';
import { chooseOption, getComparison, runComparison } from '../src/service/index.ts';
import { coverageQuestion } from '../src/compare/choose-coverage.ts';

// ASKED ONCE (decisions 43 and 44a): a confirmation is carried only on the same RFQ, for the same field, with exactly the same words; two independent mails that agree need no review; nothing about price, Send, sanctions,
// an approval or an image figure is ever carried or matched. Each test tries the case that must NOT carry as well as the one that must.
const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, async (tx) => { await tx.query(`DELETE FROM lane_review`); }).catch((e) => console.error('CLEANUP reviews', e.message));
  await cleanup(worlds);
});
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;

async function rfqAt(tx: Tx, w: World) {
  const rfq = await mkRfq(tx, w, 'FCL', { extra: { incoterm: null } });
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
  return rfq;
}
async function quoteBy(tx: Tx, rfqId: string, partnerId: string, total: number, coverage: unknown, sentence?: string, replyId: string | null = null) {
  const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfqId])).rows[0]!.id;
  return (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, reply_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, status, source, confidence, received_at, evidence)
     VALUES (app_current_tenant(), $1, $2, $3, $4, 'USD', $5, 'lump_sum', $5, 30, '2027-01-31', 'direct', $6, 'received', 'read', 'likely', $7, $8) RETURNING id`,
    [rfqId, lane, partnerId, replyId, total, coverage == null ? null : JSON.stringify(coverage), new Date(NOW.getTime() - 3_600_000).toISOString(), JSON.stringify(sentence ? { coverage: sentence } : {})])).rows[0]!.id as string;
}
const quote = async (tx: Tx, rfqId: string, name: string, total: number, coverage: unknown, sentence?: string) => quoteBy(tx, rfqId, await mkPartner(tx, { name }), total, coverage, sentence);
const optionOf = async (tx: Tx, rfqId: string, partner: string) => (await getComparison(tx, rfqId)).options.find((o) => o.partners[0] === partner)!;
const SAYS = { from: 'port', to: 'port', covers_to: null, text: 'Port to port rate' };
const WORDS = 'Port to port, discharge at Hamad';

describe('carried: the same question, the same RFQ, the same words (decision 43)', () => {
  it('[answered:coverage_carried] a coverage answered once answers a later quote of the SAME partner that says exactly the same, shown as carried, and the log row is not an agreement', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const p = await mkPartner(tx, { name: 'Alpha' });
      const q1 = await quoteBy(tx, rfq.id, p, 900, SAYS, WORDS);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const a = await optionOf(tx, rfq.id, 'Alpha');
      await chooseOption(tx, actor(w), rfq.id, a.id, [], { now: NOW, coverage: { answer: 'yes' } });
      await tx.query(`UPDATE partner_quote SET status = 'superseded' WHERE id = $1`, [q1]);   // the partner revises its price and says the same words
      await quoteBy(tx, rfq.id, p, 950, SAYS, WORDS);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const b = await optionOf(tx, rfq.id, 'Alpha');
      expect(b.coverageQuestion.needed).toBe(false);
      expect(b.coverageQuestion.auto).toMatchObject([{ basis: 'carried', answer: 'yes', by: 'Sara Coordinator' }]);
      await chooseOption(tx, actor(w), rfq.id, b.id, [], { now: NOW });   // no coverage given: nothing is asked
      const given = (await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfq.id])).rows[0].coverage_confirmed as Array<{ basis?: string }>;
      expect(given.map((g) => g.basis)).toEqual(['person', 'carried']);
      const rows = (await tx.query(`SELECT basis, agreed, source_ref FROM review_log WHERE rfq_id = $1 AND kind = 'coverage' ORDER BY id`, [rfq.id])).rows;
      expect(rows.map((r) => r.basis)).toEqual(['person', 'carried']);
      expect(rows[1].agreed).toBeNull();
      expect(rows[1].source_ref).toMatch(/^confirmation:/);
      const acc = (await reviewAccuracy(tx)).find((r) => r.kind === 'coverage')!;
      expect(acc).toMatchObject({ reviews: 1, carried: 1, matched: 0 });
      expect(acc.agreedSeen + acc.agreedUnseen).toBe(0);
    });
  });

  it('[answered:coverage_not_across_partners] the SAME sentence from two partners does not carry (ruled 7 Dec: the partner is in the key); the person is asked for the second partner too', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Alpha', 900, SAYS, WORDS);
      await quote(tx, rfq.id, 'Beta', 1000, SAYS, WORDS);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      await chooseOption(tx, actor(w), rfq.id, (await optionOf(tx, rfq.id, 'Alpha')).id, [], { now: NOW, coverage: { answer: 'yes' } });
      const b = await optionOf(tx, rfq.id, 'Beta');
      expect(b.coverageQuestion.needed).toBe(true);
      expect(b.coverageQuestion.auto).toEqual([]);
      await expect(chooseOption(tx, actor(w), rfq.id, b.id, [], { now: NOW })).rejects.toMatchObject({ code: 'coverage_question' });
      // and the two partners' keys are different texts
      const keys = (await tx.query(`SELECT text_shown FROM rfq_confirmation WHERE rfq_id = $1 AND field = 'coverage' AND state = 'live'`, [rfq.id])).rows.map((r) => r.text_shown as string);
      expect(keys).toHaveLength(1);
      expect(keys[0]).toMatch(/\| partner [0-9a-f-]{36} \|/);
    });
  });

  it('[answered:carry_stops_on_other_words] does NOT carry for different words, nor for a quote that says nothing from another partner', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Alpha', 900, SAYS, WORDS);
      await quote(tx, rfq.id, 'Differ', 1000, { ...SAYS, text: 'Port to port rate, haulage extra' }, 'Port to port, haulage extra');
      await quote(tx, rfq.id, 'Silent', 1100, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      await chooseOption(tx, actor(w), rfq.id, (await optionOf(tx, rfq.id, 'Alpha')).id, [], { now: NOW, coverage: { answer: 'yes' } });
      for (const p of ['Differ', 'Silent']) {
        const o = await optionOf(tx, rfq.id, p);
        expect(o.coverageQuestion.needed, p).toBe(true);
        expect(o.coverageQuestion.auto, p).toEqual([]);
        await expect(chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW })).rejects.toMatchObject({ code: 'coverage_question' });
      }
    });
  });

  it('a quote that says nothing carries only for the SAME partner (a revised request answered by the same partner)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const p = await mkPartner(tx, { name: 'Alpha' });
      const q1 = await quoteBy(tx, rfq.id, p, 900, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      await chooseOption(tx, actor(w), rfq.id, (await optionOf(tx, rfq.id, 'Alpha')).id, [], { now: NOW, coverage: { answer: 'yes' } });
      await tx.query(`UPDATE partner_quote SET status = 'superseded' WHERE id = $1`, [q1]);
      await quoteBy(tx, rfq.id, p, 950, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const again = await optionOf(tx, rfq.id, 'Alpha');
      expect(again.coverageQuestion.auto).toMatchObject([{ basis: 'carried' }]);
    });
  });

  it('does NOT carry to another RFQ', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const one = await rfqAt(tx, w), two = await rfqAt(tx, w);
      for (const r of [one, two]) await quote(tx, r.id, `P-${r.reference}`, 900, SAYS, WORDS);
      for (const r of [one, two]) await runComparison(tx, actor(w), r.id, { now: NOW });
      await chooseOption(tx, actor(w), one.id, (await optionOf(tx, one.id, `P-${one.reference}`)).id, [], { now: NOW, coverage: { answer: 'yes' } });
      const o = await optionOf(tx, two.id, `P-${two.reference}`);
      expect(o.coverageQuestion).toMatchObject({ needed: true, auto: [] });
    });
  });

  it('[answered:undo_and_edit_ask_again] stops carrying once the fact it rests on is edited (the destination), and a person who presses Undo is asked again for good', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const p = await mkPartner(tx, { name: 'Alpha' });
      let last = await quoteBy(tx, rfq.id, p, 900, SAYS, WORDS);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      await chooseOption(tx, actor(w), rfq.id, (await optionOf(tx, rfq.id, 'Alpha')).id, [], { now: NOW, coverage: { answer: 'yes' } });
      const revise = async (total: number) => { await tx.query(`UPDATE partner_quote SET status = 'superseded' WHERE id = $1`, [last]); last = await quoteBy(tx, rfq.id, p, total, SAYS, WORDS); await runComparison(tx, actor(w), rfq.id, { now: NOW }); return optionOf(tx, rfq.id, 'Alpha'); };
      const beta = await revise(950);   // the same partner, the same words: carried
      expect(beta.coverageQuestion.auto).toHaveLength(1);
      // Undo for it: asked again, and never carried to that quote again
      await undoConfirmation(tx, { rfqId: rfq.id, field: 'coverage', targetKey: beta.partnerQuoteIds[0]!, text: beta.coverageQuestion.auto[0]!.text, actor: actor(w), basis: 'carried' });
      expect((await optionOf(tx, rfq.id, 'Alpha')).coverageQuestion).toMatchObject({ needed: true, auto: [] });
      expect(await isBlocked(tx, rfq.id, 'coverage', beta.partnerQuoteIds[0]!, beta.coverageQuestion.auto[0]!.text)).toBe(true);
      // a later revision carries again; then the destination is edited: nothing carries any more
      expect((await revise(980)).coverageQuestion.auto).toHaveLength(1);
      const closure = await invalidateFor(tx, rfq.id, ['destination'], actor(w), 'edit');
      expect(closure.confirmations).toEqual(expect.arrayContaining(['coverage', 'second_lane', 'place']));
      expect((await optionOf(tx, rfq.id, 'Alpha')).coverageQuestion).toMatchObject({ needed: true, auto: [] });
    });
  });

  it('a lane edit of a fact the answer does not rest on leaves it standing; an edit of the destination ends it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Alpha', 900, SAYS, WORDS);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const q = (await getComparison(tx, rfq.id)).options[0]!;
      await chooseOption(tx, actor(w), rfq.id, q.id, [], { now: NOW, coverage: { answer: 'yes' } });
      await updateLane(tx, actor(w), rfq.id, 1, { equipment: { containerType: '40HC', count: 3 } });
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_confirmation WHERE rfq_id = $1 AND field = 'coverage' AND state = 'live'`, [rfq.id])).rows[0].n).toBe(1);
      await updateLane(tx, actor(w), rfq.id, 1, { destText: 'Doha', destLocode: 'QADOH' });
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_confirmation WHERE rfq_id = $1 AND field = 'coverage' AND state = 'live'`, [rfq.id])).rows[0].n).toBe(0);
    });
  });
});

describe('matched: two independent mails agree (decision 44a)', () => {
  const STATED_HAMAD = { from: 'port', to: 'port', covers_to: 'Hamad', text: null };
  const CUSTOMER_MID = '<customer-request@buyer.example>';
  /** An RFQ from the customer's mail (its real Message-ID) and one quote that came in the partner's mail; the reply's hash is made by the production function (`mailHashOf`), like the intake does. */
  async function setup(tx: Tx, w: World, o: { replyMid?: string; sentence?: string; partnerEmails?: string[]; fromAddr?: string; image?: boolean; mutate?: string } = {}) {
    const rfq = await rfqAt(tx, w);
    await tx.query(`UPDATE rfq SET source = 'own_mailbox', thread_message_id = $2 ${o.mutate ?? ''} WHERE id = $1`, [rfq.id, CUSTOMER_MID]);
    const p = await mkPartner(tx, { name: 'Alpha', ...(o.partnerEmails ? { emails: o.partnerEmails } : {}) });
    const rid = (await tx.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, mail_hash, from_addr, body) VALUES (app_current_tenant(), $1, $2, $3, $4, 'rates') RETURNING id`, [rfq.id, p, mailHashOf(o.replyMid ?? '<partner-reply@seaway.example>'), o.fromAddr ?? 'rates@seaway.example'])).rows[0]!.id as string;
    const q = await quoteBy(tx, rfq.id, p, 900, STATED_HAMAD, o.sentence, rid);
    if (o.image) await tx.query(`UPDATE partner_quote SET read_from_image = true WHERE id = $1`, [q]);
    await runComparison(tx, actor(w), rfq.id, { now: NOW });
    return rfq;
  }
  /** The question as the server itself asks it (not the page's view, which hides it for an option that cannot be chosen yet). */
  const matchedOf = async (tx: Tx, rfqId: string) => { const o = (await tx.query(`SELECT id, partner_quote_ids FROM quote_option WHERE rfq_id = $1 AND status = 'current'`, [rfqId])).rows[0]!; return coverageQuestion(tx, rfqId, o.id, o.partner_quote_ids); };
  it('[answered:coverage_matched] the customer asked for Hamad, the partner (another mail, another party) says it covers Hamad: no review, shown as matched, and not an agreement in the report', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await setup(tx, w);
      const o = await optionOf(tx, rfq.id, 'Alpha');
      expect(o.coverageQuestion).toMatchObject({ needed: false, auto: [{ basis: 'matched', answer: 'yes' }] });
      await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW });
      const rows = (await tx.query(`SELECT basis, agreed FROM review_log WHERE rfq_id = $1 AND kind = 'coverage'`, [rfq.id])).rows;
      expect(rows).toEqual([{ basis: 'matched', agreed: null }]);
      expect((await reviewAccuracy(tx)).find((r) => r.kind === 'coverage')).toMatchObject({ reviews: 0, matched: 1, corrected: 0 });
      expect((await listAutoConfirmations(tx, rfq.id)).map((c) => c.basis)).toEqual(['matched']);
    });
  });
  it('[answered:matched_needs_independent_sources] the SAME mail twice (the real Message-ID, hashed by the production code), the same sender, a customer-side address, an image-read quote: never matched', async () => {
    for (const [why, o] of [
      ['the same Message-ID', { replyMid: CUSTOMER_MID }],
      ['the same Message-ID in other letters and without brackets', { replyMid: 'CUSTOMER-request@Buyer.example' }],
      ['the reply is written from the customer\'s own address', { fromAddr: 'sales@buyer.example', mutate: `, customer_email = 'sales@buyer.example'` }],
      ['the reply is written from the address of the person who asked inside', { fromAddr: 'asker@mycompany.example', mutate: `, requested_by_email = 'asker@mycompany.example'` }],
      ['the reply is written from an address the customer\'s mail mentioned', { fromAddr: 'cc@buyer.example', mutate: `, mentioned_emails = ARRAY['cc@buyer.example']` }],
      ['the partner\'s listed address is the customer\'s', { partnerEmails: ['sales@buyer.example'], mutate: `, customer_email = 'sales@buyer.example'` }],
      ['the quote was read from an image', { image: true }],
    ] as const) {
      const w = await world(worlds);
      await as(w, async (tx) => {
        const rfq = await setup(tx, w, o as never);
        expect((await matchedOf(tx, rfq.id)).auto, why).toEqual([]);
        expect((await matchedOf(tx, rfq.id)).needed, why).toBe(true);
      });
    }
  });
  it('a request typed by hand (no customer mail) matches nothing; words that limit the rate match nothing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const typed = await setup(tx, w);
      await tx.query(`UPDATE rfq SET source = 'form', thread_message_id = NULL WHERE id = $1`, [typed.id]);
      expect((await optionOf(tx, typed.id, 'Alpha')).coverageQuestion.needed).toBe(true);
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const limited = await setup(tx, w2, { sentence: 'Covers Hamad only up to the port gate' });
      expect((await optionOf(tx, limited.id, 'Alpha')).coverageQuestion).toMatchObject({ needed: true, auto: [] });
    });
  });
  it('an Undo of a matched answer asks the person and never matches that quote again', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await setup(tx, w);
      const o = await optionOf(tx, rfq.id, 'Alpha');
      const a = o.coverageQuestion.auto[0]!;
      await undoConfirmation(tx, { rfqId: rfq.id, field: 'coverage', targetKey: a.quoteId, text: a.text, actor: actor(w), basis: 'matched' });
      expect((await optionOf(tx, rfq.id, 'Alpha')).coverageQuestion).toMatchObject({ needed: true, auto: [] });
    });
  });
});

describe('a second-lane review answered once is answered the same way for the same words', () => {
  async function review(tx: Tx, rfqId: string, key: string, words: string, quoteId: string) {
    return (await tx.query(`INSERT INTO lane_review (tenant_id, rfq_id, kind, evidence_key, partner_quote_id, evidence_text, state) VALUES (app_current_tenant(), $1, 'price_stops_short', $2, $3, $4, 'open') RETURNING id`, [rfqId, key, quoteId, words])).rows[0]!.id as string;
  }
  it('[answered:second_lane_carried] carries the answer to the same words, not to other words, and never after the facts changed or an Undo', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const q1 = await quote(tx, rfq.id, 'A1', 900, SAYS, 'x'), q2 = await quote(tx, rfq.id, 'A2', 900, SAYS, 'x'), q3 = await quote(tx, rfq.id, 'A3', 900, SAYS, 'x'), q4 = await quote(tx, rfq.id, 'A4', 900, SAYS, 'x');
      const r1 = await review(tx, rfq.id, 'k1', 'Rate stops at Doha', q1);
      expect(await carryLaneReview(tx, { rfqId: rfq.id, reviewId: r1, kind: 'price_stops_short', evidence: 'Rate stops at Doha' })).toBe(false);   // nothing answered yet
      await answerReview(tx, actor(w), r1, { answer: 'one_lane_enough' }, rfq.id);
      const r2 = await review(tx, rfq.id, 'k2', 'Rate stops at Doha', q2);
      expect(await carryLaneReview(tx, { rfqId: rfq.id, reviewId: r2, kind: 'price_stops_short', evidence: 'Rate stops at Doha' })).toBe(true);
      expect((await tx.query(`SELECT state, answer, basis FROM lane_review WHERE id = $1`, [r2])).rows[0]).toEqual({ state: 'answered', answer: 'one_lane_enough', basis: 'carried' });
      const other = await review(tx, rfq.id, 'k3', 'Rate stops at Ningbo', q3);
      expect(await carryLaneReview(tx, { rfqId: rfq.id, reviewId: other, kind: 'price_stops_short', evidence: 'Rate stops at Ningbo' })).toBe(false);
      expect((await tx.query(`SELECT basis FROM review_log WHERE rfq_id = $1 AND kind = 'second_lane' ORDER BY id`, [rfq.id])).rows.map((r) => r.basis)).toEqual(['person', 'carried']);
      await invalidateFor(tx, rfq.id, ['origin'], actor(w), 'revision');
      const r4 = await review(tx, rfq.id, 'k4', 'Rate stops at Doha', q4);
      expect(await carryLaneReview(tx, { rfqId: rfq.id, reviewId: r4, kind: 'price_stops_short', evidence: 'Rate stops at Doha' })).toBe(false);
    });
  });
  it('a person who reopens their own answer carries nothing on', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const q1 = await quote(tx, rfq.id, 'B1', 900, SAYS, 'x');
      const r1 = await review(tx, rfq.id, 'k1', 'Stops at Doha', q1);
      await answerReview(tx, actor(w), r1, { answer: 'add_lane' }, rfq.id);
      await endConfirmation(tx, { rfqId: rfq.id, field: 'second_lane', targetKey: r1, actor: actor(w), reason: 'reopened' });
      expect(await findCarry(tx, rfq.id, 'second_lane', 'price_stops_short | Stops at Doha', 'other')).toBeNull();
    });
  });
});

describe('a carry does not survive an edit, on every path that edits a fact of the map (43)', () => {
  const live = async (tx: Tx, rfqId: string, field: string) => (await tx.query(`SELECT count(*)::int AS n FROM rfq_confirmation WHERE rfq_id = $1 AND field = $2 AND state = 'live'`, [rfqId, field])).rows[0].n as number;
  const remember = (tx: Tx, rfqId: string, w: World, field: 'coverage' | 'second_lane' | 'customer_name' | 'place') => rememberConfirmation(tx, { rfqId, field, targetKey: 't', text: 'some words', answer: { answer: 'yes' }, basis: 'person', actor: actor(w) });
  it('[answered:carry_stops_after_edit] a second lane added (the first lane\'s end moved too), removed, a different customer picked: the earlier answers no longer carry', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      for (const f of ['coverage', 'second_lane', 'place'] as const) await remember(tx, rfq.id, w, f);
      await addSecondLane(tx, actor(w), rfq.id, { mode: 'FCL', originText: 'Doha', originLocode: 'QADOH', destText: 'Ningbo', destLocode: 'CNNGB', alsoUpdateFirst: true });
      for (const f of ['coverage', 'second_lane', 'place']) expect(await live(tx, rfq.id, f), `${f} after addSecondLane`).toBe(0);
      expect(await findCarry(tx, rfq.id, 'coverage', 'some words', 'other')).toBeNull();
      for (const f of ['coverage', 'second_lane', 'place'] as const) await remember(tx, rfq.id, w, f);
      await removeSecondLane(tx, actor(w), rfq.id);
      for (const f of ['coverage', 'second_lane', 'place']) expect(await live(tx, rfq.id, f), `${f} after removeSecondLane`).toBe(0);
      await remember(tx, rfq.id, w, 'customer_name');
      const other = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Other Buyer', 'other buyer') RETURNING id`)).rows[0].id as string;
      await pickCustomer(tx, actor(w), rfq.id, { customerId: other });
      expect(await live(tx, rfq.id, 'customer_name'), 'customer_name after pickCustomer').toBe(0);
    });
  });
  it('the second-lane key includes the lanes the review rests on: the same words do not match across a changed lane, even if nothing invalidated the old row', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const q1 = await quote(tx, rfq.id, 'L1', 900, SAYS, 'x'), q2 = await quote(tx, rfq.id, 'L2', 900, SAYS, 'x');
      const mk = async (key: string, q: string) => (await tx.query(`INSERT INTO lane_review (tenant_id, rfq_id, kind, evidence_key, partner_quote_id, evidence_text, state) VALUES (app_current_tenant(), $1, 'price_stops_short', $2, $3, 'Rate stops at Doha', 'open') RETURNING id`, [rfq.id, key, q])).rows[0]!.id as string;
      await answerReview(tx, actor(w), await mk('a', q1), { answer: 'one_lane_enough' }, rfq.id);
      await tx.query(`UPDATE rfq_lane SET dest_locode = 'QADOH' WHERE rfq_id = $1`, [rfq.id]);   // a lane change that bypassed every service
      const r2 = await mk('b', q2);
      expect(await carryLaneReview(tx, { rfqId: rfq.id, reviewId: r2, kind: 'price_stops_short', evidence: 'Rate stops at Doha' })).toBe(false);
    });
  });
});

describe('what is never carried, matched, copied or answered by someone else', () => {
  it('[answered:never_carried] refuses Send, a sanctions decision, an approval, the price, and anything read from an image, for every basis but a person', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      expect(NEVER_CARRIED).toEqual(expect.arrayContaining(['send', 'sanctions_decision', 'approval', 'option_choice', 'incomplete_ack', 'markup', 'image_fields', 'partner_image_figures']));
      for (const field of NEVER_CARRIED) {
        for (const basis of ['carried', 'matched', 'customer_answer', 'copied'] as const) {
          await expect(rememberConfirmation(tx, { rfqId: rfq.id, field, text: 'same words', basis, actor: actor(w) }), `${field} ${basis}`).rejects.toBeInstanceOf(NeverCarried);
        }
        // a person's own act on it is not remembered at all, so nothing can later be answered by it
        expect(await rememberConfirmation(tx, { rfqId: rfq.id, field, text: 'same words', basis: 'person', actor: actor(w) })).toBeNull();
        expect(await findCarry(tx, rfq.id, field, 'same words', 'x')).toBeNull();
      }
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_confirmation WHERE rfq_id = $1`, [rfq.id])).rows[0].n).toBe(0);
    });
  });
  it('a carried answer is never a source for another carry (only a person\'s own answer is)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await rememberConfirmation(tx, { rfqId: rfq.id, field: 'coverage', targetKey: 'a', text: 'T', answer: { answer: 'yes' }, basis: 'carried', actor: actor(w) });
      expect(await findCarry(tx, rfq.id, 'coverage', 'T', 'b')).toBeNull();
      await rememberConfirmation(tx, { rfqId: rfq.id, field: 'coverage', targetKey: 'a2', text: 'T', answer: { answer: 'yes' }, basis: 'person', actor: actor(w) });
      expect(await findCarry(tx, rfq.id, 'coverage', ' t  ', 'b')).toMatchObject({ targetKey: 'a2' });   // the same words, case and spacing aside
      expect(await findCarry(tx, rfq.id, 'coverage', 'T and more', 'b')).toBeNull();
      void coverageQuestion;
    });
  });
});
