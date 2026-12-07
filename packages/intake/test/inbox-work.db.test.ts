import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '@spot/db';
import type { Viewer } from '@spot/kernel';
import { appDb, closeDbs, makeCompany, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { loadPanel, loadWorkList, markLooked, rfqWork, type Work } from '../src/inbox/index.ts';

/**
 * THE ONE SOURCE against the database (decisions 60 to 63): every tag appears and clears at the right moment of an RFQ's life, the four kinds of work that arrive with no mail are under
 * "Needs me", and (decision 61) opening the pane, "last looked" and marking a mail read change no tag.
 */
const PLACES = [['XWAAA', 'XW', 'Work Port A'], ['XWBBB', 'XW', 'Work Port B']] as const;
beforeAll(async () => { for (const [code, c, name] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1, $2, $3, '1-------', 'test') ON CONFLICT DO NOTHING`, [code, c, name]); });
afterAll(async () => { await closeDbs(); });

interface World { t: string; sara: string; omar: string; mina: string; customer: string }
async function world(): Promise<World> {
  const t = await makeCompany(`Work Co ${randomUUID().slice(0, 6)}`);
  return withTenant(appDb(), t, async (tx) => {
    const sara = await makeUser(tx), omar = await makeUser(tx), mina = await makeUser(tx, 'manager');
    const customer = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Work Buyer', 'work buyer ' || gen_random_uuid()) RETURNING id`)).rows[0].id as string;
    return { t, sara, omar, mina, customer };
  });
}
const coord = (userId: string): Viewer => ({ userId, role: 'coordinator' });
let refSeq = 0;
/** An RFQ that is complete (nothing for "Check the request" to ask), held by `assignee`. */
async function readyRfq(tx: Tx, w: World, assignee: string | null): Promise<string> {
  const id = (await tx.query(
    `INSERT INTO rfq (tenant_id, reference, assignee_id, created_by_id, customer_id, goods, incoterm, ready_date) VALUES (app_current_tenant(), $1, $2, $2, $3, 'tiles', 'FOB', current_date + 7) RETURNING id`,
    [`RFQ-2026-${String(70000 + ++refSeq)}`, assignee, w.customer])).rows[0].id as string;
  await tx.query(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_locode, dest_locode, equipment) VALUES (app_current_tenant(), $1, 1, 'FCL', 'XWAAA', 'XWBBB', '{"containerType":"40HC","count":1}')`, [id]);
  return id;
}
const partner = async (tx: Tx, name: string) => (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails) VALUES (app_current_tenant(), $1, $1 || gen_random_uuid(), $2) RETURNING id`, [name, [`${name.toLowerCase().replace(/\W/g, '')}@partner.test`]])).rows[0].id as string;
const request = async (tx: Tx, rfq: string, p: string, status: 'draft' | 'sent', kind = 'partner_request') => (await tx.query(
  `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, partner_id, sent_at, created_by) VALUES (app_current_tenant(), $1, $2, $3, 'partner', '{p@partner.test}', 's', 'b', $4, CASE WHEN $3 = 'sent' THEN now() - interval '1 hour' END, 'x') RETURNING id`,
  [rfq, kind, status, p])).rows[0].id as string;
const reply = async (tx: Tx, rfq: string, p: string, outcome: string, purpose = 'quote') => (await tx.query(
  `INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, outcome, purpose, received_at) VALUES (app_current_tenant(), $1, $2, $3, $4, now()) RETURNING id`, [rfq, p, outcome, purpose])).rows[0].id as string;
const price = async (tx: Tx, rfq: string, p: string | null, o: { replyId?: string; needsLane?: boolean; image?: boolean } = {}) => (await tx.query(
  `INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, reply_id, currency, unit_amount, unit, needs_lane, read_from_image, source, sheet_line_id) VALUES (app_current_tenant(), $1, $2, $3, 'USD', 1500, 'per_container', $4, $5, 'read', CASE WHEN $2::uuid IS NULL THEN gen_random_uuid() END) RETURNING id`,
  [rfq, p, o.replyId ?? null, o.needsLane ?? false, o.image ?? false])).rows[0].id as string;
const option = async (tx: Tx, rfq: string, quotes: string[]) => (await tx.query(
  `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, currency, complete) VALUES (app_current_tenant(), $1, gen_random_uuid(), $2, 'USD', true) RETURNING id`, [rfq, quotes])).rows[0].id as string;
const quotation = async (tx: Tx, rfq: string, opt: string, by: string, o: { version?: number; status?: string; validUntil?: string } = {}) => (await tx.query(
  `INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, status, sent_at, created_by)
   VALUES (app_current_tenant(), $1, $2, $3, 'USD', 1500, 10, 1650, $4, coalesce($6::date, current_date + 30), $5, CASE WHEN $5 IN ('sent', 'accepted') THEN now() - interval '1 day' END, $4) RETURNING id`,
  [rfq, o.version ?? 1, opt, by, o.status ?? 'draft', o.validUntil ?? null])).rows[0].id as string;

const workOf = async (w: World, rfq: string, who = w.sara, now?: Date): Promise<Work> => withTenant(appDb(), w.t, async (tx) => (await rfqWork(tx, coord(who), [rfq], now ? { now } : {})).get(rfq)!);
const sql = (w: World, text: string, p: unknown[] = []) => withTenant(appDb(), w.t, async (tx) => (await tx.query(text, p)).rows);
const tagOf = async (w: World, rfq: string, who?: string, now?: Date) => { const x = await workOf(w, rfq, who, now); return `${x.step}/${x.tag.code}${Object.keys(x.tag.params).length ? JSON.stringify(x.tag.params) : ''}`; };
const needsMe = async (w: World) => withTenant(appDb(), w.t, async (tx) => (await loadWorkList(tx, coord(w.sara), { folder: 'needs_me' })).items.map((i) => i.rfqId));

describe('an RFQ\'s life, step by step: each tag appears and clears at the right moment', () => {
  it('check, ask the partners, the replies, compare, the price, the manager, Send, the customer, Won, the protection document, the booking, the hand-over, passed on', async () => {
    const w = await world();
    const r = await withTenant(appDb(), w.t, (tx) => readyRfq(tx, w, w.sara));
    // check the request: a missing customer is something to check; once complete it still waits on "Looks right, ask the partners"
    await sql(w, `UPDATE rfq SET customer_id = NULL WHERE id = $1`, [r]);
    expect(await tagOf(w, r)).toBe('check_request/needs_check');
    await sql(w, `UPDATE rfq SET customer_id = $2 WHERE id = $1`, [r, w.customer]);
    expect(await tagOf(w, r)).toBe('check_request/needs_check');
    // an open lane review and an unconfirmed customer address are things to check too
    await sql(w, `UPDATE rfq SET customer_email = 'buyer@work.test' WHERE id = $1`, [r]);
    await sql(w, `UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [r]);
    expect(await tagOf(w, r)).toBe('check_request/needs_check');
    await sql(w, `UPDATE rfq SET customer_email_confirmed_at = now() WHERE id = $1`, [r]);
    // ask the partners: drafts to send, then sent and waiting inside the wait time
    const { a, b } = await withTenant(appDb(), w.t, async (tx) => ({ a: await partner(tx, 'Alpha Lines'), b: await partner(tx, 'Beta Cargo') }));
    const [da, db] = await withTenant(appDb(), w.t, async (tx) => [await request(tx, r, a, 'draft'), await request(tx, r, b, 'draft')]);
    expect(await tagOf(w, r)).toBe('ask_partners/needs_send_requests');
    await sql(w, `UPDATE rfq_message SET status = 'sent', sent_at = now() - interval '1 hour' WHERE id = ANY($1::uuid[])`, [[da, db]]);
    await sql(w, `UPDATE rfq SET rfq_deadline = now() + interval '2 days' WHERE id = $1`, [r]);
    expect(await tagOf(w, r)).toBe('ask_partners/waiting_partners{"replied":0,"asked":2}');
    expect((await workOf(w, r)).folder).toBe('waiting_partners');
    // a reply with options needs a person; choosing one makes it a price, and the count moves on
    const ra = await withTenant(appDb(), w.t, (tx) => reply(tx, r, a, 'options'));
    expect(await tagOf(w, r)).toBe('ask_partners/needs_partner_reply_read');
    const qa = await withTenant(appDb(), w.t, async (tx) => { await tx.query(`UPDATE partner_reply SET outcome = 'quote' WHERE id = $1`, [ra]); return price(tx, r, a, { replyId: ra }); });
    expect(await tagOf(w, r)).toBe('ask_partners/waiting_partners{"replied":1,"asked":2}');
    // a price whose lane is not said, and figures read from an image, need a person too
    const qx = await withTenant(appDb(), w.t, (tx) => price(tx, r, b, { needsLane: true }));
    expect(await tagOf(w, r)).toBe('ask_partners/needs_partner_reply_read');
    await sql(w, `UPDATE partner_quote SET needs_lane = false, read_from_image = true WHERE id = $1`, [qx]);
    expect(await tagOf(w, r)).toBe('compare/needs_partner_reply_read');   // the figures are ticked beside the option, on "Compare prices" (round 3.2)
    await sql(w, `UPDATE partner_quote SET image_confirmed_at = now(), image_confirmed_by = $2 WHERE id = $1`, [qx, w.sara]);
    // both in: compare
    expect(await tagOf(w, r)).toBe('compare/needs_compare');
    await sql(w, `UPDATE rfq SET stage = 'compare', compared_at = now() WHERE id = $1`, [r]);
    expect(await tagOf(w, r)).toBe('compare/needs_compare');
    // chosen: set the price; drafted: send it
    const opt = await withTenant(appDb(), w.t, (tx) => option(tx, r, [qa]));
    await sql(w, `UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [r, opt]);
    expect(await tagOf(w, r)).toBe('price_quotation/needs_quotation');
    const cq = await withTenant(appDb(), w.t, (tx) => quotation(tx, r, opt, w.sara));
    expect(await tagOf(w, r)).toBe('send_quotation/needs_send_quotation');
    // the manager: waiting, then the answer came back (a no-mail case): Needs me; a new request after a decline waits again
    const ask = async (status = 'pending') => (await sql(w, `INSERT INTO approval_request (tenant_id, rfq_id, kind, subject_id, terms_hash, requested_by, manager_id, status, decided_by, decided_at, decision_reason, requested_at)
      VALUES (app_current_tenant(), $1, 'markup', $2, repeat('a', 64), $3, $4, $5, CASE WHEN $5 <> 'pending' THEN $4::uuid END, CASE WHEN $5 <> 'pending' THEN now() END, CASE WHEN $5 = 'declined' THEN 'The markup is too low for this lane.' END, clock_timestamp()) RETURNING id`, [r, cq, w.sara, w.mina, status]))[0].id as string;
    const ap = await ask();
    expect(await tagOf(w, r)).toBe('send_quotation/waiting_manager');
    expect(await needsMe(w)).not.toContain(r);
    await sql(w, `UPDATE approval_request SET status = 'declined', decided_by = $2, decided_at = now(), decision_reason = 'The markup is too low for this lane.' WHERE id = $1`, [ap, w.mina]);
    expect(await tagOf(w, r)).toBe('price_quotation/approval_back');
    expect(await needsMe(w)).toContain(r);
    const ap2 = await ask();
    expect(await tagOf(w, r)).toBe('send_quotation/waiting_manager');
    await sql(w, `UPDATE approval_request SET status = 'approved', decided_by = $2, decided_at = now() WHERE id = $1`, [ap2, w.mina]);
    expect(await tagOf(w, r)).toBe('send_quotation/approval_back');
    // Send: waiting on the customer
    await sql(w, `UPDATE customer_quote SET status = 'sent', sent_at = now() WHERE id = $1`, [cq]);
    await sql(w, `UPDATE rfq SET stage = 'awaiting' WHERE id = $1`, [r]);
    expect(await tagOf(w, r)).toBe('after_send/waiting_customer');
    expect((await workOf(w, r)).folder).toBe('waiting_customer');
    // a reminder drafted by the after-sales tick is something to send
    const rem = (await sql(w, `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'customer_reminder', 'draft', 'customer', '{b@c.test}', 's', 'b', 'system:aftersales') RETURNING id`, [r]))[0].id;
    expect(await tagOf(w, r)).toBe('after_send/needs_send_reminder');
    await sql(w, `UPDATE rfq_message SET status = 'sent', sent_at = now() WHERE id = $1`, [rem]);
    expect(await tagOf(w, r)).toBe('after_send/waiting_customer');
    // the customer answered: needs a person until handled
    const ans = (await sql(w, `INSERT INTO customer_answer (tenant_id, rfq_id, quote_id, intent, read_by) VALUES (app_current_tenant(), $1, $2, 'question', 'rules') RETURNING id`, [r, cq]))[0].id;
    expect(await tagOf(w, r)).toBe('after_send/customer_answered');
    await sql(w, `UPDATE customer_answer SET handled_at = now(), handled_by = $2 WHERE id = $1`, [ans, `user:${w.sara}`]);
    expect(await tagOf(w, r)).toBe('after_send/waiting_customer');
    // a revision (decision 53): the change opens it; the same steps run again in the same pane; Send closes it
    await sql(w, `UPDATE rfq SET revision_opened_at = now(), stage = 'sourcing', chosen_option_id = NULL WHERE id = $1`, [r]);
    await sql(w, `UPDATE partner_quote SET status = 'superseded' WHERE rfq_id = $1`, [r]);
    await sql(w, `UPDATE rfq_message SET status = 'superseded' WHERE rfq_id = $1 AND kind = 'partner_request'`, [r]);
    const dr = await withTenant(appDb(), w.t, (tx) => request(tx, r, a, 'draft'));
    expect(await tagOf(w, r)).toBe('ask_partners/needs_send_requests');
    await sql(w, `UPDATE rfq_message SET status = 'sent', sent_at = now() WHERE id = $1`, [dr]);
    expect(await tagOf(w, r)).toBe('ask_partners/waiting_partners{"replied":0,"asked":1}');   // the earlier reply of Alpha is before this request: not counted
    const q2 = await withTenant(appDb(), w.t, (tx) => price(tx, r, a));
    expect(await tagOf(w, r)).toBe('compare/needs_compare');
    const opt2 = await withTenant(appDb(), w.t, (tx) => option(tx, r, [q2]));
    await sql(w, `UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [r, opt2]);
    expect(await tagOf(w, r)).toBe('price_quotation/needs_quotation');
    const cq2 = await withTenant(appDb(), w.t, (tx) => quotation(tx, r, opt2, w.sara, { version: 2 }));
    expect(await tagOf(w, r)).toBe('send_quotation/needs_send_quotation');
    await sql(w, `UPDATE customer_quote SET status = 'superseded', replaced_by_version = 2, replaced_at = now() WHERE id = $1`, [cq]);   // as the Send route does
    await sql(w, `UPDATE customer_quote SET status = 'sent', sent_at = now() WHERE id = $1`, [cq2]);
    await sql(w, `UPDATE rfq SET revision_opened_at = NULL, stage = 'awaiting' WHERE id = $1`, [r]);
    expect(await tagOf(w, r)).toBe('after_send/waiting_customer');
    // Won: one leg per chosen partner; protection asked, drafted, sent (the partner's turn), the reply in, read: the booking; confirmed: the hand-over; both documents: won; passed on
    await sql(w, `UPDATE customer_quote SET status = 'accepted' WHERE id = $1`, [cq2]);
    await sql(w, `UPDATE rfq SET status = 'won', stage = 'closed', won_at = now(), closed_at = now() WHERE id = $1`, [r]);
    expect(await tagOf(w, r)).toBe('won_handover/needs_handover');   // no leg (nothing to book): straight to the hand-over
    const leg = (await sql(w, `INSERT INTO booking_leg (tenant_id, rfq_id, partner_id, cases, customer_quote_id) VALUES (app_current_tenant(), $1, $2, '{new_customer}', $3) RETURNING id`, [r, a, cq2]))[0].id as string;
    expect(await tagOf(w, r)).toBe('won_protection/needs_protection');
    expect((await workOf(w, r)).folder).toBe('won');
    const pm = (await sql(w, `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, partner_id, leg_id, created_by) VALUES (app_current_tenant(), $1, 'partner_protection', 'draft', 'partner', '{p@partner.test}', 's', 'b', $2, $3, 'x') RETURNING id`, [r, a, leg]))[0].id;
    await sql(w, `UPDATE booking_leg SET protection_answer = 'yes', answered_at = now(), answered_by = $2, protection_message_id = $3 WHERE id = $1`, [leg, w.sara, pm]);
    expect(await tagOf(w, r)).toBe('won_protection/needs_protection');
    await sql(w, `UPDATE rfq_message SET status = 'sent', sent_at = now() WHERE id = $1`, [pm]);
    expect(await tagOf(w, r)).toBe('won_protection/waiting_partner_protection');
    expect((await workOf(w, r)).tag.whose).toBe('partners');
    await withTenant(appDb(), w.t, (tx) => reply(tx, r, a, 'nothing', 'protection'));
    expect(await tagOf(w, r)).toBe('won_protection/needs_protection');
    await sql(w, `UPDATE booking_leg SET reply_read_at = now(), reply_read_by = $2 WHERE id = $1`, [leg, w.sara]);
    expect(await tagOf(w, r)).toBe('won_booking/needs_booking');
    await sql(w, `UPDATE booking_leg SET confirmed_at = now(), confirmed_how = 'by_hand', confirmed_by = $2 WHERE id = $1`, [leg, w.sara]);
    expect(await tagOf(w, r)).toBe('won_handover/needs_handover');
    await sql(w, `INSERT INTO timeline_event (tenant_id, rfq_id, actor, kind, data) VALUES (app_current_tenant(), $1, $2, 'handover.operations', '{"format":"pdf"}')`, [r, `user:${w.sara}`]);
    expect(await tagOf(w, r)).toBe('won_handover/needs_handover');   // one of the two documents
    await sql(w, `INSERT INTO timeline_event (tenant_id, rfq_id, actor, kind, data) VALUES (app_current_tenant(), $1, $2, 'handover.accounts', '{"format":"csv"}')`, [r, `user:${w.sara}`]);
    expect(await tagOf(w, r)).toBe('won_handover/won');
    expect((await workOf(w, r)).needsMe).toBe(false);
    await sql(w, `UPDATE rfq SET passed_on_at = now() WHERE id = $1`, [r]);
    expect(await tagOf(w, r)).toBe('won_handover/passed_on');
    expect((await workOf(w, r)).folder).toBe('passed_on');
    const passed = await withTenant(appDb(), w.t, (tx) => loadWorkList(tx, coord(w.sara), { folder: 'passed_on' }));
    expect(passed.items.map((i) => i.rfqId)).toContain(r);
    expect(passed.counts.passed_on).toBe(1);
  });

  it('skipping the protection document waits on the manager; lost, expired, cancelled and paused are nobody\'s turn', async () => {
    const w = await world();
    const r = await withTenant(appDb(), w.t, (tx) => readyRfq(tx, w, w.sara));
    const a = await withTenant(appDb(), w.t, (tx) => partner(tx, 'Gamma'));
    await sql(w, `UPDATE rfq SET status = 'won', stage = 'closed', won_at = now(), closed_at = now() WHERE id = $1`, [r]);
    const leg = (await sql(w, `INSERT INTO booking_leg (tenant_id, rfq_id, partner_id, cases) VALUES (app_current_tenant(), $1, $2, '{new_partner}') RETURNING id`, [r, a]))[0].id;
    const ap = (await sql(w, `INSERT INTO approval_request (tenant_id, rfq_id, kind, subject_id, terms_hash, requested_by, manager_id) VALUES (app_current_tenant(), $1, 'protection_skip', $2, repeat('b', 64), $3, $4) RETURNING id`, [r, leg, w.sara, w.mina]))[0].id;
    await sql(w, `UPDATE booking_leg SET protection_answer = 'no', answered_at = now(), answered_by = $2, skip_reason_code = 'urgent', skip_approval_id = $3 WHERE id = $1`, [leg, w.sara, ap]);
    expect(await tagOf(w, r)).toBe('won_protection/waiting_manager');
    await sql(w, `UPDATE approval_request SET status = 'approved', decided_by = $2, decided_at = now() WHERE id = $1`, [ap, w.mina]);
    expect(await tagOf(w, r)).toBe('won_booking/needs_booking');   // the manager's answer came back: Needs me
    for (const s of ['lost', 'expired', 'cancelled'] as const) {
      const x = await withTenant(appDb(), w.t, (tx) => readyRfq(tx, w, w.sara));
      await sql(w, `UPDATE rfq SET status = $2, stage = 'closed', closed_at = now() WHERE id = $1`, [x, s]);
      expect(await tagOf(w, x)).toBe(`closed/${s}`);
      expect((await workOf(w, x)).needsMe).toBe(false);
    }
    const p = await withTenant(appDb(), w.t, (tx) => readyRfq(tx, w, w.sara));
    await sql(w, `UPDATE rfq SET status = 'paused', paused_at = now(), paused_by = 'x' WHERE id = $1`, [p]);
    expect(await tagOf(w, p)).toBe('check_request/paused');
  });
});

describe('the four kinds of work that arrive with no mail are under "Needs me"', () => {
  it('no partner replied in the wait time; a manager\'s answer came back; a quotation about to lapse; an unassigned RFQ in the common mailbox', async () => {
    const w = await world();
    const now = new Date();
    // (1) no partner replied within the wait time: the clock of the work, not a mail; waiting longer clears it
    const r1 = await withTenant(appDb(), w.t, async (tx) => {
      const r = await readyRfq(tx, w, w.sara);
      await tx.query(`UPDATE rfq SET stage = 'sourcing', rfq_deadline = $2 WHERE id = $1`, [r, new Date(now.getTime() + 3_600_000)]);
      await request(tx, r, await partner(tx, 'Silent One'), 'sent'); await request(tx, r, await partner(tx, 'Silent Two'), 'sent');
      return r;
    });
    expect(await tagOf(w, r1, w.sara, now)).toBe('ask_partners/waiting_partners{"replied":0,"asked":2}');
    expect(await tagOf(w, r1, w.sara, new Date(now.getTime() + 2 * 3_600_000))).toBe('ask_partners/no_partner_reply');   // the same RFQ, two hours later
    await sql(w, `UPDATE rfq SET rfq_deadline = now() - interval '1 minute' WHERE id = $1`, [r1]);
    expect(await tagOf(w, r1)).toBe('ask_partners/no_partner_reply');
    expect(await needsMe(w)).toContain(r1);
    await sql(w, `UPDATE rfq SET rfq_deadline = now() + interval '1 day' WHERE id = $1`, [r1]);   // "wait longer"
    expect(await needsMe(w)).not.toContain(r1);
    // (2) the manager's answer came back (no mail): see the life test for both answers; here the list
    const r2 = await withTenant(appDb(), w.t, async (tx) => {
      const r = await readyRfq(tx, w, w.sara);
      const q = await price(tx, r, await partner(tx, 'Delta'));
      const o = await option(tx, r, [q]);
      await tx.query(`UPDATE rfq SET stage = 'quote', chosen_option_id = $2 WHERE id = $1`, [r, o]);
      const cq = await quotation(tx, r, o, w.sara);
      await tx.query(`INSERT INTO approval_request (tenant_id, rfq_id, kind, subject_id, terms_hash, requested_by, manager_id, status, decided_by, decided_at) VALUES (app_current_tenant(), $1, 'credit', $2, repeat('c', 64), $3, $4, 'approved', $4, now())`, [r, cq, w.sara, w.mina]);
      return r;
    });
    expect(await tagOf(w, r2)).toBe('send_quotation/approval_back');
    expect(await needsMe(w)).toContain(r2);
    // (3) a sent quotation, unanswered, valid until within 2 days: the date is a param; an answer from the customer, or a later day of validity, clears it
    const { r3, cq3 } = await withTenant(appDb(), w.t, async (tx) => {
      const r = await readyRfq(tx, w, w.sara);
      const q = await price(tx, r, await partner(tx, 'Epsilon'));
      const o = await option(tx, r, [q]);
      await tx.query(`UPDATE rfq SET stage = 'awaiting', chosen_option_id = $2 WHERE id = $1`, [r, o]);
      return { r3: r, cq3: await quotation(tx, r, o, w.sara, { status: 'sent', validUntil: new Date(now.getTime() + 20 * 86_400_000).toISOString().slice(0, 10) }) };
    });
    expect(await tagOf(w, r3)).toBe('after_send/waiting_customer');
    const lapse = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);
    await sql(w, `UPDATE customer_quote SET valid_until = $2 WHERE id = $1`, [cq3, lapse]);
    const lapsing = await workOf(w, r3);
    expect(lapsing).toMatchObject({ step: 'after_send', needsMe: true, tag: { code: 'quotation_lapsing', whose: 'you' } });
    expect(String(lapsing.tag.params.date)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await needsMe(w)).toContain(r3);
    await sql(w, `UPDATE customer_quote SET valid_until = current_date + 10 WHERE id = $1`, [cq3]);
    expect(await tagOf(w, r3)).toBe('after_send/waiting_customer');
    // (4) an unassigned RFQ in the common mailbox: every coordinator may claim it, so it is under every coordinator's Needs me; claiming it clears it for the others
    const r4 = await withTenant(appDb(), w.t, async (tx) => { const r = await readyRfq(tx, w, null); await tx.query(`UPDATE rfq SET source = 'common_mailbox', created_by_id = NULL WHERE id = $1`, [r]); return r; });
    expect(await tagOf(w, r4, w.sara)).toBe('check_request/unassigned');
    expect(await tagOf(w, r4, w.omar)).toBe('check_request/unassigned');
    expect(await needsMe(w)).toContain(r4);
    const omarList = await withTenant(appDb(), w.t, (tx) => loadWorkList(tx, coord(w.omar), { folder: 'needs_me' }));
    expect(omarList.items.map((i) => i.rfqId)).toEqual([r4]);   // none of Sara's own
    await sql(w, `UPDATE rfq SET assignee_id = $2 WHERE id = $1`, [r4, w.omar]);
    expect(await needsMe(w)).not.toContain(r4);
    expect(await workOf(w, r4, w.sara)).toBeUndefined();   // no longer Sara's to see (decision 12)
    expect(await tagOf(w, r4, w.omar)).toBe('check_request/needs_check');
    // a manager has no Needs me (no inbox): the visibility is the board's, never unassigned RFQs
    expect((await withTenant(appDb(), w.t, (tx) => loadWorkList(tx, { userId: w.mina, role: 'manager' }, { folder: 'needs_me' }))).items).toEqual([]);
  });
});

describe('decision 61: looking never changes a tag', () => {
  it('opening the pane (look=1), "last looked", a mail arriving and being marked read: the work of every RFQ is the same before and after', async () => {
    const w = await world();
    const ids = await withTenant(appDb(), w.t, async (tx) => {
      const out: string[] = [];
      const box = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'google', $2) RETURNING id`, [w.sara, `sara-${randomUUID().slice(0, 6)}@work.test`])).rows[0].id;
      // a set of RFQs in different states, each with a partner reply mail and a customer mail in the bunch (the old "reply to read" came from these and "last looked")
      for (const stage of ['new', 'sourcing', 'awaiting']) {
        const r = await readyRfq(tx, w, w.sara);
        await tx.query(`UPDATE rfq SET stage = $2 WHERE id = $1`, [r, stage]);
        if (stage !== 'new') await request(tx, r, await partner(tx, `Look ${stage}`), 'sent');
        await tx.query(`INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, role, direction, received_at) VALUES (app_current_tenant(), $1, $2, $3, 'partner', 'in', now()), (app_current_tenant(), $1, $2, $4, 'customer', 'in', now())`, [r, box, `lk-${r}`, `lc-${r}`]);
        out.push(r);
      }
      return out;
    });
    const all = async () => withTenant(appDb(), w.t, async (tx) => JSON.stringify([...(await rfqWork(tx, coord(w.sara), ids)).entries()].sort()));
    const list = async () => withTenant(appDb(), w.t, async (tx) => { const l = await loadWorkList(tx, coord(w.sara), { folder: 'needs_me' }); return JSON.stringify({ counts: l.counts, items: l.items.map((i) => [i.rfqId, i.work]) }); });
    const before = await all(), beforeList = await list();
    expect((await sql(w, `SELECT count(*)::int AS n FROM rfq_user_view WHERE user_id = $1`, [w.sara]))[0].n).toBe(0);
    // opening the pane with look=1 (it sets "last looked"), and the bunch's own "last looked"
    for (const r of ids) await withTenant(appDb(), w.t, (tx) => loadPanel(tx, coord(w.sara), r, { look: true }));
    expect((await sql(w, `SELECT count(*)::int AS n FROM rfq_user_view WHERE user_id = $1`, [w.sara]))[0].n).toBe(3);
    expect(await all()).toBe(before);
    for (const r of ids) await withTenant(appDb(), w.t, (tx) => markLooked(tx, w.sara, r));
    expect(await all()).toBe(before);
    // another mail joins each bunch (a mail is not work by itself: only what a person or the readers made of it is)
    await sql(w, `INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, role, direction, received_at) SELECT app_current_tenant(), x.rfq_id, x.mailbox_id, x.provider_id || '-2', 'customer', 'in', now() FROM rfq_mail_ref x WHERE x.rfq_id = ANY($1::uuid[]) AND x.role = 'customer'`, [ids]);
    expect(await all()).toBe(before);
    expect(await list()).toBe(beforeList);
    // "last looked" far in the past, and in the future: no difference
    await sql(w, `UPDATE rfq_user_view SET viewed_at = now() - interval '30 days' WHERE user_id = $1`, [w.sara]);
    expect(await all()).toBe(before);
    await sql(w, `UPDATE rfq_user_view SET viewed_at = now() + interval '30 days' WHERE user_id = $1`, [w.sara]);
    expect(await all()).toBe(before);
    // a mail being marked read is the provider's state: nothing of it is in the database, and the one source reads nothing else; the panel's work equals the list's
    expect(await list()).toBe(beforeList);
    const panel = await withTenant(appDb(), w.t, (tx) => loadPanel(tx, coord(w.sara), ids[1]!, { look: true }));
    expect(panel!.work).toEqual(JSON.parse(before).find((e: [string, Work]) => e[0] === ids[1])[1]);
  });
});
