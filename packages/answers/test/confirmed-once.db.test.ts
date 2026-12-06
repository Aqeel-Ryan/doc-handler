// ASKED ONCE (decisions 44b and 44c): the customer's own answer to a question MARSA drafted counts as the confirmation, only for the question asked and only with the answering sentence in the customer's mail;
// an unclear answer goes to the person. After a revision only what changed and what depends on it is asked again.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '@spot/db';
import { reviewAccuracy, rememberConfirmation, findCarry } from '@spot/kernel';
import { hashMessageId } from '@spot/mail';
import { setUsageSink } from '../../llm/src/index.ts';
import { appDb, addPlaces, cleanup, CUSTOMER, mkRfq, world, withTenant, NOW, type World } from '../../sourcing/test/service-kit.ts';
import { applyAmendment, confirmFromCustomerAnswer, handleCustomerMail, listAnswers, readAnswerToQuestion, type HookMail, type OutcomePorts } from '../src/service/index.ts';

setUsageSink(() => undefined);
const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const ports: OutcomePorts = { async recordOutcome() {}, async pauseRfq() {}, async resumeRfq() {} };
const MSGID = '<our-questions-1@spot.test>';
const mail = (text: string, o: { verified?: boolean; inReplyTo?: string[]; at?: Date } = {}): HookMail => ({ from: { address: CUSTOMER.email }, subject: 'Re: your questions', text, receivedAt: o.at ?? NOW, senderCheck: { verified: o.verified ?? true }, ...(o.inReplyTo ? { inReplyTo: o.inReplyTo, references: o.inReplyTo } : {}) });
/** MARSA's questions as they were SENT to the customer (the way the Send route records it): status sent, sent_at, the Message-ID hash replies link back by. */
async function sendQuestion(tx: Tx, rfqId: string, o: { at?: Date; status?: string; id?: string } = {}) {
  await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, status, sent_at, rfc_message_id_hash, created_by) VALUES (app_current_tenant(), $1, 'customer_questions', 'customer', ARRAY['x@y.test'], 'Your request', $2, $3, $4, $5, 'test')`,
    [rfqId, `Hello,\n1. ${QUESTION.text}`, o.status ?? 'sent', o.status && o.status !== 'sent' ? null : (o.at ?? new Date(NOW.getTime() - 3_600_000)), hashMessageId(o.id ?? MSGID)]);
}
const QUESTION = { field: 'destination', text: '“Doha port” could be more than one place. Which one?', options: ['Doha (QADOH)', 'Hamad Port (QAHMD)'] };
const hook = (tx: Tx, m: HookMail, r: { id: string; reference: string }, w: World) => handleCustomerMail(tx, m, { ...r, assignee_id: w.user }, { reader: null, ports, now: NOW });
async function rfqAsking(tx: Tx, w: World) {
  const r = await mkRfq(tx, w, 'FCL', { lane: { destText: 'Doha port', destLocode: null }, extra: { openQuestions: [QUESTION] } });
  return r;
}
const lane = async (tx: Tx, id: string) => (await tx.query(`SELECT origin_locode, dest_locode, dest_text FROM rfq_lane WHERE rfq_id = $1`, [id])).rows[0];

describe('reading the customer\'s answer against the question that was asked (pure)', () => {
  it('one choice named: answered, with the sentence that names it', () => {
    expect(readAnswerToQuestion('Hello,\nWe mean Hamad Port, please.\nThanks', QUESTION)).toMatchObject({ kind: 'answered', option: { code: 'QAHMD' }, sentence: 'We mean Hamad Port, please.' });
    expect(readAnswerToQuestion('QADOH', QUESTION)).toMatchObject({ kind: 'answered', option: { code: 'QADOH' } });
  });
  it('unclear goes to the person: no choice, two choices, a negation, a question', () => {
    expect(readAnswerToQuestion('Please call me', QUESTION)).toEqual({ kind: 'unclear', why: 'none' });
    expect(readAnswerToQuestion('Doha or Hamad Port, either is fine', QUESTION)).toEqual({ kind: 'unclear', why: 'several' });
    expect(readAnswerToQuestion('Not Doha, the other one', QUESTION).kind).toBe('unclear');
    expect(readAnswerToQuestion('Is it Doha you mean?', QUESTION)).toEqual({ kind: 'unclear', why: 'question' });
  });
  it('the sentence kept is 300 characters at most', () => {
    const long = `Hamad Port ${'because '.repeat(80)}.`;
    const r = readAnswerToQuestion(long, QUESTION);
    expect(r.kind === 'answered' && r.sentence.length <= 300).toBe(true);
  });
});

describe('the hook: the customer\'s answer is the confirmation (44b)', () => {
  it('[answered:place_customer_answer] a clear answer to the question that was asked fills the place, is tagged customer_answer with the sentence, is not asked again, and is no agreement in the report', async () => {
    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      const r = await rfqAsking(tx, w);
      await sendQuestion(tx, r.id);
      const out = await hook(tx, mail('Hi,\nThe destination is Hamad Port.\nRegards', { inReplyTo: [MSGID] }), r, w);
      expect(out?.intent).toBe('customer_answer_confirmed');
      expect(await lane(tx, r.id)).toMatchObject({ dest_locode: 'QAHMD', dest_text: 'Hamad Port' });
      expect((await tx.query(`SELECT open_questions FROM rfq WHERE id = $1`, [r.id])).rows[0].open_questions).toEqual([]);
      const c = (await tx.query(`SELECT field, target_key, basis, evidence, state FROM rfq_confirmation WHERE rfq_id = $1`, [r.id])).rows;
      expect(c).toEqual([{ field: 'place', target_key: 'destination', basis: 'customer_answer', evidence: 'The destination is Hamad Port.', state: 'live' }]);
      const log = (await tx.query(`SELECT kind, basis, agreed, evidence FROM review_log WHERE rfq_id = $1`, [r.id])).rows;
      expect(log).toEqual([{ kind: 'place', basis: 'customer_answer', agreed: null, evidence: 'The destination is Hamad Port.' }]);
      expect((await reviewAccuracy(tx)).find((a) => a.kind === 'place')).toMatchObject({ reviews: 0, customerAnswered: 1, corrected: 0 });
      expect((await tx.query(`SELECT 1 FROM rfq_message WHERE rfq_id = $1 AND kind = 'customer_questions' AND status = 'draft'`, [r.id])).rowCount).toBe(0);   // nothing left to ask
    });
  });
  it('[answered:unclear_answer_goes_to_person] an unclear answer changes nothing: the question stays open and the assignee is told as before', async () => {
    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      const r = await rfqAsking(tx, w);
      await sendQuestion(tx, r.id);
      const out = await hook(tx, mail('Doha or Hamad Port, whichever is cheaper.', { inReplyTo: [MSGID] }), r, w);
      expect(out?.intent).toBe('customer_answer_early');
      expect((await lane(tx, r.id)).dest_locode).toBeNull();
      expect((await tx.query(`SELECT open_questions FROM rfq WHERE id = $1`, [r.id])).rows[0].open_questions).toHaveLength(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_confirmation WHERE rfq_id = $1`, [r.id])).rows[0].n).toBe(0);
    });
  });
  it('counts only for the question that was asked: a place named for the other end, or for a side already confirmed, is not taken', async () => {
    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      const r = await rfqAsking(tx, w);
      await sendQuestion(tx, r.id);
      // the origin is not in question: its words are not an answer to the destination question
      const res = await confirmFromCustomerAnswer(tx, { ...r, assignee_id: w.user }, { text: 'We ship from Shanghai.', receivedAt: NOW });
      expect(res.confirmed).toEqual([]);
      // a side that is already confirmed is not overwritten by a later mail
      await tx.query(`UPDATE rfq_lane SET dest_locode = 'QADOH', dest_text = 'Doha' WHERE rfq_id = $1`, [r.id]);
      expect((await confirmFromCustomerAnswer(tx, { ...r, assignee_id: w.user }, { text: 'Hamad Port.', receivedAt: NOW })).confirmed).toEqual([]);
      expect((await lane(tx, r.id)).dest_locode).toBe('QADOH');
    });
  });
  it('[answered:question_must_have_been_sent] a question that was only stored or drafted is never answered; an answer mail OLDER than the sent question is not an answer; a mail that is not a reply to it goes to the person', async () => {
    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      const none = await rfqAsking(tx, w);                                             // never sent
      expect((await hook(tx, mail('The destination is Hamad Port.'), none, w))?.intent).toBe('customer_answer_early');
      expect((await lane(tx, none.id)).dest_locode).toBeNull();
      const draft = await rfqAsking(tx, w);                                            // only a draft of the questions
      await sendQuestion(tx, draft.id, { status: 'draft' });
      await hook(tx, mail('The destination is Hamad Port.', { inReplyTo: [MSGID] }), draft, w);
      expect((await lane(tx, draft.id)).dest_locode).toBeNull();
      const older = await rfqAsking(tx, w);                                            // the mail came BEFORE the question went
      await sendQuestion(tx, older.id, { at: new Date(NOW.getTime() + 3_600_000) });
      await hook(tx, mail('The destination is Hamad Port.', { inReplyTo: [MSGID] }), older, w);
      expect((await lane(tx, older.id)).dest_locode).toBeNull();
      const other = await rfqAsking(tx, w);                                            // sent, but this mail replies to something else
      await sendQuestion(tx, other.id);
      const out = await hook(tx, mail('Our Doha office will receive the paperwork.', { inReplyTo: ['<something-else@x.test>'] }), other, w);
      expect(out?.intent).toBe('customer_answer_early');
      expect((await lane(tx, other.id)).dest_locode).toBeNull();
      expect((await tx.query(`SELECT open_questions FROM rfq WHERE id = $1`, [other.id])).rows[0].open_questions).toHaveLength(1);
      // the same mail IS an answer when it replies to the sent question (and says Doha plainly)
      const yes = await rfqAsking(tx, w);
      await sendQuestion(tx, yes.id);
      expect((await hook(tx, mail('Our Doha office will receive the paperwork.', { inReplyTo: [MSGID] }), yes, w))?.intent).toBe('customer_answer_confirmed');
    });
  });
  it('a mail that is not from a verified customer sender never reaches it', async () => {
    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      const r = await rfqAsking(tx, w);
      expect((await hook(tx, mail('Hamad Port.', { verified: false }), r, w))?.intent).toBe('customer_mail_unverified');
      expect((await lane(tx, r.id)).dest_locode).toBeNull();
    });
  });
  it('a quotation figure, a price or an image number is never what it reads: the only thing it can fill is a place of the question\'s own choices', async () => {
    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      const r = await rfqAsking(tx, w);
      await sendQuestion(tx, r.id);
      const before = (await tx.query(`SELECT goods, weight_kg, incoterm FROM rfq WHERE id = $1`, [r.id])).rows[0];
      await hook(tx, mail('Hamad Port. Our budget is USD 900, weight 5000 kg, FOB.', { inReplyTo: [MSGID] }), r, w);
      expect((await tx.query(`SELECT goods, weight_kg, incoterm FROM rfq WHERE id = $1`, [r.id])).rows[0]).toEqual(before);
    });
  });
});

describe('after a revision only what changed and what depends on it is asked again (44c)', () => {
  async function revised(tx: Tx, w: World, changes: Record<string, { from: unknown; to: unknown }>) {
    const r = await mkRfq(tx, w, 'FCL');
    const o = (await tx.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, currency, price, complete, eligible) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], 'USD', 1000, true, true) RETURNING id`, [r.id])).rows[0].id;
    await tx.query(`INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, status, created_by, sent_at) VALUES (app_current_tenant(), $1, 1, $2, 'USD', 1000, 10, 1100, $3, '2099-01-01', 'sent', $3, $4)`, [r.id, o, w.user, new Date(NOW.getTime() - 3600_000)]);
    // what the person confirmed before the revision
    for (const f of ['coverage', 'second_lane', 'place'] as const) await rememberConfirmation(tx, { rfqId: r.id, field: f, targetKey: `t-${f}`, text: `${f} words`, answer: { answer: 'yes' }, basis: 'person', actor: `user:${w.user}` });
    await tx.query(`INSERT INTO amendment_proposal (tenant_id, rfq_id, kind, changes) VALUES (app_current_tenant(), $1, 'change', $2)`, [r.id, JSON.stringify(changes)]);
    const pid = (await listAnswers(tx, r.id)).proposals[0]!.id;
    return { r, res: await applyAmendment(tx, `user:${w.user}`, r.id, pid, NOW) };
  }
  const live = async (tx: Tx, rfqId: string) => (await tx.query(`SELECT field FROM rfq_confirmation WHERE rfq_id = $1 AND state = 'live' ORDER BY field`, [rfqId])).rows.map((x) => x.field as string);
  it('a changed container count asks no place, coverage or second-lane question again', async () => {
    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      const { r, res } = await revised(tx, w, { containers: { from: 2, to: 3 } });
      expect(res.reasked).not.toEqual(expect.arrayContaining(['place', 'coverage', 'second_lane']));
      expect(res.standing).toEqual(expect.arrayContaining(['place', 'coverage', 'second_lane', 'customer_name', 'customer_address']));
      expect(await live(tx, r.id)).toEqual(['coverage', 'place', 'second_lane']);
      expect(await findCarry(tx, r.id, 'coverage', 'coverage words', 'another')).toMatchObject({ targetKey: 't-coverage' });
    });
  });
  it('[answered:revision_asks_dependents] a changed destination asks the place, the coverage and the second lane again, and the customer\'s name and address stand', async () => {
    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      const { r, res } = await revised(tx, w, { destination: { from: 'Hamad', to: 'Doha' } });
      expect(res.reasked).toEqual(expect.arrayContaining(['place', 'coverage', 'second_lane']));
      expect(res.reasked).not.toContain('customer_name');
      expect(await live(tx, r.id)).toEqual([]);
      expect(await findCarry(tx, r.id, 'coverage', 'coverage words', 'another')).toBeNull();
      expect((await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'amendment.applied'`, [r.id])).rows[0].data.asked_again).toEqual(expect.arrayContaining(['coverage']));
    });
  });
  it('a changed date or Incoterm asks no confirmation again', async () => {
    const w = await world(worlds);
    await withTenant(appDb(), w.t, async (tx) => {
      const { r, res } = await revised(tx, w, { incoterm: { from: 'FOB', to: 'CIF' } });
      expect(res.reasked.filter((f) => ['place', 'coverage', 'second_lane'].includes(f))).toEqual([]);
      expect(await live(tx, r.id)).toEqual(['coverage', 'place', 'second_lane']);
    });
  });
});
