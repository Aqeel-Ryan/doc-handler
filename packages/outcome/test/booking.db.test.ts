import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { saveChoice } from '@spot/kernel';
import { decideApproval } from '@spot/quoting/approval';
import {
  answerProtection, applyFirstPassedOnAnswer, bookingState, cancelLegs, confirmParties, draftBooking, markBookingSentByHand, markReplyRead, onMessageSent, recordBookingDeclined, recordOutcome, recordProtectionDeclined,
  refreshProtectionDraft, reopenRfq, saveBookingDetails,
} from '../src/service/index.ts';
import { assertNoCustomerBooking, recordPartnerReply } from '@spot/sourcing/service';
import { draftView, prepareSend, refreshFooter } from '@spot/quoting/send';
import { FakeStore, fakeScanner, totalFor } from '../../sourcing/test/service-kit.ts';
import { addPlaces, appDb, cleanup, mkRfq, NOW, sentQuote, withTenant, world, type World } from './kit.ts';

// AFTER WON (round 2.3): the legs, the protection step, the booking confirmation, "Passed on by me". Nothing here sends: a draft is a row, and the Send route (apps/api/test/booking-api.db.test.ts) is where a person sends.
const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const me = (w: World) => `user:${w.user}`;
const SHIPPER = 'Hanbo Manufacturing Ltd', CONSIGNEE = 'Doha Imports LLC';

async function doc(tx: Tx, w: World, version = 1, replaced = false) {
  const id = randomUUID();
  await tx.query(`INSERT INTO company_document (id, tenant_id, kind, version, filename, mime, bytes, sha256, object_key, uploaded_by, replaced_at, replaced_by) VALUES ($1, app_current_tenant(), 'partner_protection', $2, 'Partner-protection.pdf', 'application/pdf', 100, $3, $4, $5, $6, $7)`,
    [id, version, 'a'.repeat(63) + version, `k/${id}`, w.user, replaced ? NOW : null, replaced ? w.user : null]);
  return id;
}
const parties = (tx: Tx, rfqId: string, source: 'mail' | 'person', shipper = SHIPPER) => tx.query(
  `INSERT INTO rfq_party (tenant_id, rfq_id, role, name, country, address_text, source, created_by) VALUES (app_current_tenant(), $1, 'shipper', $2, 'CN', '12 Harbour Road, Ningbo', $3, 'user:test'), (app_current_tenant(), $1, 'consignee', $4, 'QA', 'Salwa Road, Doha', $3, 'user:test')`,
  [rfqId, shipper, source, CONSIGNEE]);
/** A won RFQ with one partner. */
async function won(tx: Tx, w: World, o: { protection?: 'off' | 'new_customer' | 'new_partner' | 'both' } = {}) {
  if (o.protection && o.protection !== 'off') await tx.query(`UPDATE company_setting SET partner_protection_enabled = true, protection_case_new_customer = $1, protection_case_new_partner = $2`, [o.protection === 'new_customer' || o.protection === 'both', o.protection === 'new_partner' || o.protection === 'both']);
  const rfq = await mkRfq(tx, w, 'FCL');
  const q = await sentQuote(tx, w, rfq.id, { sentAt: NOW, validUntil: '2099-12-31', cost: 1000, markup: 12, partnerName: 'Han River Lines' });
  await recordOutcome(tx, me(w), rfq.id, { outcome: 'won', how: 'hand', now: NOW });
  const legs = (await tx.query(`SELECT * FROM booking_leg WHERE rfq_id = $1`, [rfq.id])).rows;
  return { rfq, q, leg: legs[0]!, legs };
}
const sendIt = async (tx: Tx, messageId: string) => tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = $2 WHERE id = $1`, [messageId, NOW]);
const reply = (tx: Tx, rfqId: string, partnerId: string, purpose: string) => tx.query(
  `INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, subject, body, received_at, purpose) VALUES (app_current_tenant(), $1, $2, 'pasted', 'Re: document', 'Signed.', $3, $4) RETURNING id`, [rfqId, partnerId, NOW, purpose]);

describe('Won makes the legs and nothing else', () => {
  it('switch off: one leg per chosen partner, no case, ready at once; no draft, no message, no alert; the timeline and audit say so', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w);
      expect(leg).toMatchObject({ generation: 1, cases: [], protection_answer: null, quote_version: 1 });
      expect((await bookingState(tx, rfq.id, w.user)).legs[0]).toMatchObject({ state: 'ready', partner: 'Han River Lines' });
      expect((await tx.query(`SELECT 1 FROM rfq_message WHERE rfq_id = $1 AND kind IN ('partner_protection', 'partner_booking')`, [rfq.id])).rowCount).toBe(0);
      expect((await tx.query(`SELECT 1 FROM alert WHERE rfq_id = $1`, [rfq.id])).rowCount).toBe(0);
      expect((await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'booking.cases'`, [rfq.id])).rowCount).toBe(1);
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE entity_id = $1 AND action = 'booking.started'`, [rfq.id])).rowCount).toBe(1);
    });
  });
  it('the cases: a new customer asks (case 1); an existing customer asks only for a partner never seen (case 2); a known partner on an existing customer asks nothing; both ticked on a new customer ask ONCE', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await tx.query(`UPDATE company_setting SET partner_protection_enabled = true, protection_case_new_customer = true, protection_case_new_partner = false`);
      expect((await won(tx, w)).leg.cases).toEqual(['new_customer']);
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      await tx.query(`UPDATE company_setting SET partner_protection_enabled = true, protection_case_new_customer = false, protection_case_new_partner = true`);
      const a = await won(tx, w2);
      expect(a.leg.cases).toEqual([]);   // a NEW customer is not case 2's
      // the customer now counts as known (a booking was confirmed) and the partner as known (a confirmed leg): no question; a different partner: case 2
      await tx.query(`UPDATE rfq SET booking_confirmed_at = now() WHERE id = $1`, [a.rfq.id]);
      await tx.query(`UPDATE booking_leg SET confirmed_at = now(), confirmed_by = $2, confirmed_how = 'sent' WHERE id = $1`, [a.leg.id, w2.user]);
      const custId = (await tx.query(`SELECT customer_id FROM rfq WHERE id = $1`, [a.rfq.id])).rows[0].customer_id;
      const mk = async (partnerId?: string) => {
        const r = await mkRfq(tx, w2, 'FCL'); await tx.query(`UPDATE rfq SET customer_id = $2 WHERE id = $1`, [r.id, custId]);
        await sentQuote(tx, w2, r.id, { sentAt: NOW, validUntil: '2099-12-31', partnerId });
        await recordOutcome(tx, me(w2), r.id, { outcome: 'won', how: 'hand', now: NOW });
        return (await tx.query(`SELECT cases FROM booking_leg WHERE rfq_id = $1`, [r.id])).rows[0].cases as string[];
      };
      expect(await mk(a.q.partnerId)).toEqual([]);
      expect(await mk()).toEqual(['new_partner']);
    });
    const w3 = await world(worlds);
    await as(w3, async (tx) => { expect((await won(tx, w3, { protection: 'both' })).leg.cases).toEqual(['new_customer']); });
  });
});

describe('the protection step: a person answers; Yes drafts, nothing is sent', () => {
  it('Yes without a company document is refused with the plain sentence; with one it makes ONE draft with the document attached, no customer, route, cargo or party, and sends nothing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w, { protection: 'new_customer' });
      expect((await bookingState(tx, rfq.id, w.user)).legs[0]!.state).toBe('asking');
      await expect(answerProtection(tx, me(w), leg.id, { answer: 'yes' })).rejects.toMatchObject({ code: 'refused', message: expect.stringContaining('no partner protection document yet') });
      await expect(answerProtection(tx, 'system:x', leg.id, { answer: 'yes' })).rejects.toMatchObject({ code: 'invalid' });
      const d = await doc(tx, w);
      const r = await answerProtection(tx, me(w), leg.id, { answer: 'yes', now: NOW });
      expect(r.state).toBe('protection_drafted');
      const m = (await tx.query(`SELECT kind, status, subject, body, to_addrs, leg_id, partner_id FROM rfq_message WHERE id = $1`, [r.messageId])).rows[0];
      expect(m).toMatchObject({ kind: 'partner_protection', status: 'draft', leg_id: leg.id });
      const text = `${m.subject}\n${m.body}`;
      for (const x of ['Zebrafinch', 'Pemberton', 'ZF-PO', 'Shanghai', 'tiles', 'FCL', 'USD', 'Hanbo']) expect(text, x).not.toContain(x);
      expect(text).toContain(rfq.reference);
      expect((await tx.query(`SELECT company_document_id FROM message_file WHERE message_id = $1`, [r.messageId])).rows[0].company_document_id).toBe(d);
      expect((await tx.query(`SELECT 1 FROM rfq_message WHERE rfq_id = $1 AND status IN ('sent', 'sending')`, [rfq.id])).rowCount).toBe(1);   // only the quotation of the test kit
      await expect(answerProtection(tx, me(w), leg.id, { answer: 'no', reasonCode: 'urgent' })).rejects.toMatchObject({ code: 'conflict' });   // answered once
      expect((await tx.query(`SELECT field FROM review_log WHERE rfq_id = $1 AND kind = 'protection_choice'`, [rfq.id])).rows).toEqual([{ field: 'send_document' }]);
    });
  });
  it('after the draft is sent the state is waiting; the partner\'s reply opens "I have read it"; the tick (a person) opens the booking confirmation; a refusal is recorded with a code and blocks it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w, { protection: 'new_customer' });
      await doc(tx, w);
      const r = await answerProtection(tx, me(w), leg.id, { answer: 'yes' });
      await sendIt(tx, r.messageId!);
      const st = async () => (await bookingState(tx, rfq.id, w.user)).legs[0]!.state;
      expect(await st()).toBe('protection_sent');
      await reply(tx, rfq.id, leg.partner_id, 'protection');
      expect(await st()).toBe('reply_in');
      await expect(draftBooking(tx, me(w), leg.id)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Read the partner') });
      await markReplyRead(tx, me(w), leg.id, NOW);
      expect(await st()).toBe('ready');
      await expect(markReplyRead(tx, me(w), leg.id)).rejects.toMatchObject({ code: 'conflict' });
      expect((await tx.query(`SELECT field FROM review_log WHERE rfq_id = $1 AND kind = 'booking'`, [rfq.id])).rows).toEqual([{ field: 'reply_read' }]);
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const { rfq, leg } = await won(tx, w2, { protection: 'new_customer' });
      await doc(tx, w2);
      await sendIt(tx, (await answerProtection(tx, me(w2), leg.id, { answer: 'yes' })).messageId!);
      await expect(recordProtectionDeclined(tx, me(w2), leg.id, 'because' as never)).rejects.toMatchObject({ code: 'invalid' });
      await recordProtectionDeclined(tx, me(w2), leg.id, 'terms_not_accepted');
      expect((await bookingState(tx, rfq.id, w2.user)).legs[0]!.state).toBe('protection_declined');
      await expect(draftBooking(tx, me(w2), leg.id)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('declined the protection document') });
      // "book anyway" is a skip, with the approval rules (no manager here: a coded reason)
      await answerProtection(tx, me(w2), leg.id, { answer: 'no', reasonCode: 'other' });
      expect((await bookingState(tx, rfq.id, w2.user)).legs[0]!.state).toBe('ready');
    });
  });
  it('No needs a coded reason; with no manager it is recorded and the leg is ready; with a manager the existing approval engine is asked and the leg waits until the manager approves', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w, { protection: 'new_customer' });
      await expect(answerProtection(tx, me(w), leg.id, { answer: 'no' })).rejects.toMatchObject({ code: 'invalid' });
      await expect(answerProtection(tx, me(w), leg.id, { answer: 'no', reasonCode: 'made up' })).rejects.toMatchObject({ code: 'invalid' });
      expect((await answerProtection(tx, me(w), leg.id, { answer: 'no', reasonCode: 'partner_known_in_practice', note: 'We ship with them weekly.' })).state).toBe('ready');
      expect((await tx.query(`SELECT skip_reason_code, skip_note, skip_approval_id FROM booking_leg WHERE id = $1`, [leg.id])).rows[0]).toEqual({ skip_reason_code: 'partner_known_in_practice', skip_note: 'We ship with them weekly.', skip_approval_id: null });
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE action = 'protection.skipped' AND entity_id = $1`, [leg.id])).rowCount).toBe(1);
      void rfq;
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const mina = (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role, handle) VALUES (app_current_tenant(), $1, 'Mina', 'manager', 'mina') RETURNING id`, [`mina-${randomUUID().slice(0, 6)}@x.test`])).rows[0].id as string;
      await tx.query(`UPDATE app_user SET manager_id = $2 WHERE id = $1`, [w2.user, mina]);
      await tx.query(`UPDATE company_setting SET managers_enabled = true`);
      const { rfq, leg } = await won(tx, w2, { protection: 'new_customer' });
      const r = await answerProtection(tx, me(w2), leg.id, { answer: 'no', reasonCode: 'urgent' });
      expect(r).toMatchObject({ state: 'skip_pending' });
      expect((await tx.query(`SELECT kind, status, subject_id, manager_id FROM approval_request WHERE rfq_id = $1`, [rfq.id])).rows).toEqual([{ kind: 'protection_skip', status: 'pending', subject_id: leg.id, manager_id: mina }]);
      await expect(draftBooking(tx, me(w2), leg.id)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('manager') });
      // nobody approves their own work; the manager decides; a decline sends the coordinator back to the question
      expect(await decideApproval(tx, { rfqId: rfq.id, requestId: r.approvalId!, userId: w2.user, decision: 'approve' })).toMatchObject({ kind: 'refused' });
      expect(await decideApproval(tx, { rfqId: rfq.id, requestId: r.approvalId!, userId: mina, decision: 'decline', reason: 'Send the document first, please.' })).toMatchObject({ kind: 'declined' });
      expect((await bookingState(tx, rfq.id, w2.user)).legs[0]!.state).toBe('asking');
      const again = await answerProtection(tx, me(w2), leg.id, { answer: 'no', reasonCode: 'urgent' });
      expect(again.approvalId).not.toBe(r.approvalId);
      expect(await decideApproval(tx, { rfqId: rfq.id, requestId: again.approvalId!, userId: mina, decision: 'approve' })).toMatchObject({ kind: 'approved' });
      expect((await bookingState(tx, rfq.id, w2.user)).legs[0]!.state).toBe('ready');
      // a request of a leg that was cancelled by a reopen no longer stands
      await cancelLegs(tx, me(w2), rfq.id, NOW);
    });
  });
  it('the Owner replaced the document after the draft was made: the draft can be brought to the current version (a new hash) and only a draft can', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w, { protection: 'new_customer' });
      const d1 = await doc(tx, w, 1);
      const r = await answerProtection(tx, me(w), leg.id, { answer: 'yes' });
      await tx.query(`UPDATE company_document SET replaced_at = now(), replaced_by = $2 WHERE id = $1`, [d1, w.user]);
      const d2 = await doc(tx, w, 2);
      expect((await bookingState(tx, rfq.id, w.user)).legs[0]!.documentReplaced).toBe(true);
      expect(await refreshProtectionDraft(tx, me(w), leg.id)).toMatchObject({ messageId: r.messageId, version: 2 });
      expect((await tx.query(`SELECT company_document_id FROM message_file WHERE message_id = $1`, [r.messageId])).rows[0].company_document_id).toBe(d2);
      expect((await bookingState(tx, rfq.id, w.user)).legs[0]!.documentReplaced).toBe(false);
      await sendIt(tx, r.messageId!);
      await expect(refreshProtectionDraft(tx, me(w), leg.id)).rejects.toMatchObject({ code: 'conflict' });
    });
  });
});

describe('the booking confirmation', () => {
  it('refused until the shipper and consignee are named and a person has checked them; then ONE draft with the partner\'s own rate, the parties under choice 2, no cost, markup or selling price, and the customer nowhere', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w);
      await expect(draftBooking(tx, me(w), leg.id)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Name the shipper and the consignee') });
      await parties(tx, rfq.id, 'mail');
      await expect(draftBooking(tx, me(w), leg.id)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Looks right') });
      expect(await confirmParties(tx, me(w), rfq.id)).toEqual({ confirmed: 2 });
      const a = await draftBooking(tx, me(w), leg.id);
      expect(a.created).toBe(true);
      expect((await draftBooking(tx, me(w), leg.id))).toEqual({ messageId: a.messageId, created: false });   // one per leg
      const m = (await tx.query(`SELECT kind, status, subject, body FROM rfq_message WHERE id = $1`, [a.messageId])).rows[0];
      expect(m).toMatchObject({ kind: 'partner_booking', status: 'draft' });
      expect(m.subject).toContain(rfq.reference);
      expect(m.body).toContain('Shipper: Hanbo Manufacturing Ltd, CN, 12 Harbour Road, Ningbo');   // choice 2 not answered: the fallback with_contact
      expect(m.body).toContain('Consignee: Doha Imports LLC, QA, Salwa Road, Doha');
      expect(m.body).toContain('USD 500.00 per container'); expect(m.body).toContain('MSC');
      for (const x of ['Zebrafinch', 'Pemberton', 'ZF-PO', '1,120', '1,000.00', 'markup', 'margin', 'profit', 'cost', 'Marigold']) expect(m.body.toLowerCase(), x).not.toContain(x.toLowerCase());
      expect((await tx.query(`SELECT field FROM review_log WHERE rfq_id = $1 AND kind = 'parties'`, [rfq.id])).rows.map((r) => r.field)).toContain('confirm');
    });
    // ask-once choice 2: name only gives the partner the name and nothing else
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const { rfq, leg } = await won(tx, w2);
      await saveChoice(tx, { userId: w2.user, key: 'shipper_details_in_booking', value: 'name_only', actor: me(w2) });
      await parties(tx, rfq.id, 'person');
      const a = await draftBooking(tx, me(w2), leg.id);
      const body = (await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [a.messageId])).rows[0].body as string;
      expect(body).toContain('Shipper: Hanbo Manufacturing Ltd\n'); expect(body).not.toContain('Ningbo'); expect(body).not.toContain('Salwa');
    });
  });
  it('a customer who is also the shipper: ONLY the party name in the Spot-rendered block is allowed; the customer\'s email or phone or "Attn:" in the address note, the name in the subject, in the footer or in a retyped line, the customer\'s reference and a margin word are each REFUSED at draft and at Send (review B1)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w);
      await parties(tx, rfq.id, 'person', 'Zebrafinch Trading Company');
      const a = await draftBooking(tx, me(w), leg.id);   // the normal block (the name only inside the block) is allowed at draft
      const row = async () => (await tx.query(`SELECT subject, body, footer_text FROM rfq_message WHERE id = $1`, [a.messageId])).rows[0];
      const orig = await row();
      expect(orig.body).toContain('Shipper: Zebrafinch Trading Company');
      const send = async () => prepareSend(tx, { rfqId: rfq.id, messageId: a.messageId, userId: w.user, contentHash: (await draftView(tx, rfq.id, a.messageId, NOW))!.hash, now: NOW });
      const refusedBy = async () => { const r = await send(); return r.kind === 'refused' ? r.code : r.kind; };
      expect(await refusedBy()).not.toBe('customer_in_partner_message');   // the normal block: past the no-customer check (it stops later, at the mailbox, which this test has none of)
      const draftCheck = (t: { subject: string; body: string; footer?: string[] }) => assertNoCustomerBooking(tx, rfq.id, t, []);
      await draftCheck({ subject: orig.subject, body: orig.body });   // the same check the draft passes
      const cases: Array<[string, Partial<{ subject: string; body: string; footer_text: string }>]> = [
        ['(b) the customer name in the subject', { subject: `${orig.subject} Zebrafinch Trading Company` }],
        ['(c) the customer name in the footer', { footer_text: 'Zebrafinch Trading Company, Doha' }],
        ['(d) a retyped party line elsewhere in the body', { body: `${orig.body}\nShipper: Zebrafinch Trading Company, CN, 12 Harbour Road, Ningbo` }],
        ['(e) the customer\'s own reference in the body', { body: `${orig.body}\nYour PO ZF-PO-77241` }],
        ['(f) a margin word', { body: `${orig.body}\nOur margin on this is 12%.` }],
        ['(g) the customer email in the body', { body: `${orig.body}\nWrite to quillon.pemberton@zebrafinch-trading.example` }],
        ['(h) the customer name typed into the body', { body: `${orig.body}\nOur customer Zebrafinch Trading Company asks for this.` }],
      ];
      for (const [name, change] of cases) {
        await tx.query(`UPDATE rfq_message SET subject = $2, body = $3, footer_text = $4 WHERE id = $1`, [a.messageId, change.subject ?? orig.subject, change.body ?? orig.body, change.footer_text ?? orig.footer_text]);
        expect(await refusedBy(), name).toBe('customer_in_partner_message');
        if (!change.footer_text) await expect(draftCheck({ subject: change.subject ?? orig.subject, body: change.body ?? orig.body }), `${name} at write`).rejects.toMatchObject({ code: 'refused' });
        else await expect(draftCheck({ subject: orig.subject, body: orig.body, footer: [change.footer_text] }), `${name} at write`).rejects.toMatchObject({ code: 'refused' });
      }
      await tx.query(`UPDATE rfq_message SET subject = $2, body = $3, footer_text = $4 WHERE id = $1`, [a.messageId, orig.subject, orig.body, orig.footer_text]);
      expect(await refusedBy()).not.toBe('customer_in_partner_message');
    });
    // (a) the address note a party line prints is checked too: the customer's email, a phone number or "Attn:" make the draft refuse, in plain words, until the person edits the party
    for (const note of ['Attn: Quillon Pemberton, Ningbo', 'Harbour Road, mail quillon.pemberton@zebrafinch-trading.example', 'Harbour Road, call +974 4455 6677', 'Harbour Road, ref ZF-PO-77241', 'Harbour Road, our margin is 12%']) {
      const w = await world(worlds);
      await as(w, async (tx) => {
        const { rfq, leg } = await won(tx, w);
        await parties(tx, rfq.id, 'person', 'Zebrafinch Trading Company');
        await tx.query(`UPDATE rfq_party SET address_text = $2 WHERE rfq_id = $1 AND role = 'shipper'`, [rfq.id, note]);
        await expect(draftBooking(tx, me(w), leg.id), note).rejects.toMatchObject({ code: 'refused', message: expect.stringContaining('Edit the party on the RFQ first') });
      });
    }
    // the SAME party read from the customer's own mail (not yet checked by a person) is refused at the draft: the person confirms first
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const { rfq, leg } = await won(tx, w2);
      await parties(tx, rfq.id, 'mail', 'Zebrafinch Trading Company');
      await expect(draftBooking(tx, me(w2), leg.id)).rejects.toMatchObject({ code: 'conflict' });
    });
  });
  it('refreshing the footer of a legitimate booking draft works (no deadlock: the customer who is the shipper is still only in the block); a footer that names the customer is refused', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w);
      await parties(tx, rfq.id, 'person', 'Zebrafinch Trading Company');
      await tx.query(`INSERT INTO user_footer (tenant_id, user_id, text_lines) VALUES (app_current_tenant(), $1, ARRAY['Sara, Gulf Forwarding'])`, [w.user]);
      const a = await draftBooking(tx, me(w), leg.id);
      await tx.query(`UPDATE user_footer SET text_lines = ARRAY['Sara Coordinator, Gulf Forwarding Co'], version = version + 1 WHERE user_id = $1`, [w.user]);
      expect(await refreshFooter(tx, { rfqId: rfq.id, messageId: a.messageId, userId: w.user })).toEqual({ kind: 'ok' });
      expect((await tx.query(`SELECT footer_text FROM rfq_message WHERE id = $1`, [a.messageId])).rows[0].footer_text).toContain('Sara Coordinator');
      await tx.query(`UPDATE user_footer SET text_lines = ARRAY['Zebrafinch Trading Company'], version = version + 1 WHERE user_id = $1`, [w.user]);
      expect(await refreshFooter(tx, { rfqId: rfq.id, messageId: a.messageId, userId: w.user })).toMatchObject({ kind: 'customer_in_footer' });
    });
  });
  it('sent (by the Send route\'s record step) confirms the leg, sets Booking confirmed when every leg is confirmed, and moves the RFQ to Passed on by me when the person chose "after I send the confirmation"', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await saveChoice(tx, { userId: w.user, key: 'passed_on_moment', value: 'confirmation_sent', actor: me(w) });
      const { rfq, leg } = await won(tx, w);
      expect((await tx.query(`SELECT handover_moment, passed_on_at FROM rfq WHERE id = $1`, [rfq.id])).rows[0]).toEqual({ handover_moment: 'confirmation_sent', passed_on_at: null });
      await parties(tx, rfq.id, 'person');
      const a = await draftBooking(tx, me(w), leg.id);
      await sendIt(tx, a.messageId);
      await onMessageSent(tx, { messageId: a.messageId, rfqId: rfq.id, userId: w.user, kind: 'partner_booking', now: NOW });
      const r = (await tx.query(`SELECT booking_confirmed_at, passed_on_at, assignee_id, status FROM rfq WHERE id = $1`, [rfq.id])).rows[0];
      expect(r.booking_confirmed_at).toEqual(NOW); expect(r.passed_on_at).toEqual(NOW);
      expect(r).toMatchObject({ assignee_id: w.user, status: 'won' });   // a flag, not a reassignment
      expect((await bookingState(tx, rfq.id, w.user)).legs[0]).toMatchObject({ state: 'confirmed' });
      expect((await tx.query(`SELECT confirmed_how FROM booking_leg WHERE id = $1`, [leg.id])).rows[0].confirmed_how).toBe('sent');
      await onMessageSent(tx, { messageId: a.messageId, rfqId: rfq.id, userId: w.user, kind: 'partner_request', now: NOW });   // any other kind is ignored
      await saveBookingDetails(tx, me(w), leg.id, { bookingNumber: 'BK-7781', vesselVoyage: 'MSC Aurora 044E', sailingDate: '2026-12-30', cutoffNote: 'Gate in 28 Dec' });
      await expect(saveBookingDetails(tx, me(w), leg.id, { bookingNumber: 'x'.repeat(61) })).rejects.toMatchObject({ code: 'invalid' });
      expect((await bookingState(tx, rfq.id, w.user)).legs[0]!.details).toEqual({ bookingNumber: 'BK-7781', vesselVoyage: 'MSC Aurora 044E', sailingDate: '2026-12-30', cutoffNote: 'Gate in 28 Dec' });
    });
  });
  it('"I sent it myself" records the leg as confirmed by hand and makes no mail; a partner declining the booking removes Booking confirmed and labels the partner\'s quote withdrawn', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg, q } = await won(tx, w);
      await parties(tx, rfq.id, 'person');
      const before = (await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE rfq_id = $1`, [rfq.id])).rows[0].n;
      await markBookingSentByHand(tx, me(w), leg.id, NOW);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE rfq_id = $1`, [rfq.id])).rows[0].n).toBe(before);
      expect((await tx.query(`SELECT confirmed_how FROM booking_leg WHERE id = $1`, [leg.id])).rows[0].confirmed_how).toBe('by_hand');
      expect((await tx.query(`SELECT booking_confirmed_at FROM rfq WHERE id = $1`, [rfq.id])).rows[0].booking_confirmed_at).toEqual(NOW);
      await expect(recordBookingDeclined(tx, me(w), leg.id, 'nope' as never)).rejects.toMatchObject({ code: 'invalid' });
      await recordBookingDeclined(tx, me(w), leg.id, 'no_capacity', NOW);
      expect((await bookingState(tx, rfq.id, w.user)).legs[0]!.state).toBe('booking_declined');
      expect((await tx.query(`SELECT booking_confirmed_at FROM rfq WHERE id = $1`, [rfq.id])).rows[0].booking_confirmed_at).toBeNull();
      expect((await tx.query(`SELECT outcome, reason_code FROM partner_quote WHERE id = $1`, [q.partnerQuoteId])).rows[0]).toEqual({ outcome: 'withdrawn', reason_code: 'partner_withdrew' });
    });
  });
});

describe('"Passed on by me" (decision 38)', () => {
  it('after the partner\'s reply: with no protection step the RFQ is passed on at Won (the rate reply is already on record); with the step, at the reply to the document; the person still holds and can edit it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await saveChoice(tx, { userId: w.user, key: 'passed_on_moment', value: 'partner_reply', actor: me(w) });
      const { rfq } = await won(tx, w);
      expect((await tx.query(`SELECT passed_on_at, assignee_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]).toEqual({ passed_on_at: NOW, assignee_id: w.user });
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      await saveChoice(tx, { userId: w2.user, key: 'passed_on_moment', value: 'partner_reply', actor: me(w2) });
      const { rfq, leg } = await won(tx, w2, { protection: 'new_customer' });
      expect((await tx.query(`SELECT passed_on_at FROM rfq WHERE id = $1`, [rfq.id])).rows[0].passed_on_at).toBeNull();
      await doc(tx, w2);
      await sendIt(tx, (await answerProtection(tx, me(w2), leg.id, { answer: 'yes' })).messageId!);
      expect((await tx.query(`SELECT passed_on_at FROM rfq WHERE id = $1`, [rfq.id])).rows[0].passed_on_at).toBeNull();
    });
  });
  it('the first answer, given on the card of the RFQ that made the question come up, governs that RFQ; a later change never moves an RFQ that already has its moment; a reopen clears the flag', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq } = await won(tx, w);
      expect((await tx.query(`SELECT handover_moment FROM rfq WHERE id = $1`, [rfq.id])).rows[0].handover_moment).toBeNull();
      await saveChoice(tx, { userId: w.user, key: 'passed_on_moment', value: 'partner_reply', actor: me(w) });
      expect(await applyFirstPassedOnAnswer(tx, w.user, 'partner_reply', NOW)).toBe(1);
      expect((await tx.query(`SELECT handover_moment, passed_on_at FROM rfq WHERE id = $1`, [rfq.id])).rows[0]).toEqual({ handover_moment: 'partner_reply', passed_on_at: NOW });
      await saveChoice(tx, { userId: w.user, key: 'passed_on_moment', value: 'confirmation_sent', actor: me(w) });
      expect(await applyFirstPassedOnAnswer(tx, w.user, 'confirmation_sent', NOW)).toBe(0);
      expect((await tx.query(`SELECT handover_moment FROM rfq WHERE id = $1`, [rfq.id])).rows[0].handover_moment).toBe('partner_reply');
      await reopenRfq(tx, me(w), rfq.id, { now: NOW });
      expect((await tx.query(`SELECT passed_on_at, handover_moment, booking_confirmed_at FROM rfq WHERE id = $1`, [rfq.id])).rows[0]).toEqual({ passed_on_at: null, handover_moment: null, booking_confirmed_at: null });
      expect((await tx.query(`SELECT count(*)::int AS n FROM booking_leg WHERE rfq_id = $1 AND cancelled_at IS NULL`, [rfq.id])).rows[0].n).toBe(0);
    });
  });
});

describe('a reopen and a new win (decision 43: asked once per RFQ)', () => {
  it('cancels the legs and the unsent drafts (what was sent stays); the same person\'s answer for the same partner and the same document version stands for the new win; another document version asks again', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w, { protection: 'new_customer' });
      const d = await doc(tx, w);
      const r = await answerProtection(tx, me(w), leg.id, { answer: 'yes' });
      await sendIt(tx, r.messageId!);
      await reopenRfq(tx, me(w), rfq.id, { now: NOW });
      expect((await tx.query(`SELECT cancelled_at FROM booking_leg WHERE id = $1`, [leg.id])).rows[0].cancelled_at).not.toBeNull();
      expect((await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [r.messageId])).rows[0].status).toBe('sent');
      await tx.query(`UPDATE customer_quote SET status = 'sent' WHERE rfq_id = $1`, [rfq.id]);
      await recordOutcome(tx, me(w), rfq.id, { outcome: 'won', how: 'hand', now: NOW });
      const again = (await tx.query(`SELECT generation, protection_answer, protection_message_id, protection_document_id FROM booking_leg WHERE rfq_id = $1 AND cancelled_at IS NULL`, [rfq.id])).rows[0];
      expect(again).toMatchObject({ generation: 2, protection_answer: 'yes', protection_message_id: r.messageId, protection_document_id: d });
      expect((await bookingState(tx, rfq.id, w.user)).legs[0]!.state).toBe('protection_sent');   // not asked again, and no second document mail
      // the Owner replaced the document: the old answer was for another version, so it is asked again
      await reopenRfq(tx, me(w), rfq.id, { now: NOW });
      await tx.query(`UPDATE company_document SET replaced_at = now(), replaced_by = $2 WHERE id = $1`, [d, w.user]);
      await doc(tx, w, 2);
      await tx.query(`UPDATE customer_quote SET status = 'sent' WHERE rfq_id = $1`, [rfq.id]);
      await recordOutcome(tx, me(w), rfq.id, { outcome: 'won', how: 'hand', now: NOW });
      expect((await bookingState(tx, rfq.id, w.user)).legs[0]).toMatchObject({ state: 'asking' });
    });
  });
});

describe('a partner\'s reply to the protection document or the booking confirmation is read by a person, never by a model (decision 32)', () => {
  it('it is stored with its purpose and its files, NOTHING reads it for prices (the reader is never called), no quote or option is made, the assignee gets one quiet alert, and a protection reply makes the RFQ ready to pass on', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await saveChoice(tx, { userId: w.user, key: 'passed_on_moment', value: 'partner_reply', actor: me(w) });
      const { rfq, leg } = await won(tx, w, { protection: 'new_customer' });
      await doc(tx, w);
      const m = (await answerProtection(tx, me(w), leg.id, { answer: 'yes' })).messageId!;
      await sendIt(tx, m);
      const quotesBefore = (await tx.query(`SELECT count(*)::int AS n FROM partner_quote WHERE rfq_id = $1`, [rfq.id])).rows[0].n;
      const partnerEmail = (await tx.query(`SELECT emails FROM freight_partner WHERE id = $1`, [leg.partner_id])).rows[0].emails[0] as string;
      let readerCalls = 0;
      const deps = { readReply: (async () => { readerCalls++; throw new Error('a model read a protection reply'); }) as never, store: new FakeStore(), scanner: fakeScanner, totalFor, reader: null, readImages: (async () => { readerCalls++; return null; }) as never, now: NOW };
      const r = await recordPartnerReply(tx, { rfqId: rfq.id, partnerId: leg.partner_id, from: partnerEmail, subject: 'Re: document', body: 'Signed. USD 900 per container, valid to 31 Dec.', messageId: '<sig1@han.example>', receivedAt: NOW, attachments: [{ filename: 'signed.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode('%PDF-1.4 signed') }] }, deps);
      expect(readerCalls).toBe(0);
      expect(r).toMatchObject({ outcome: 'nothing', quoteId: null, duplicate: false });
      expect((await tx.query(`SELECT purpose, request_id, outcome FROM partner_reply WHERE id = $1`, [r.replyId])).rows[0]).toEqual({ purpose: 'protection', request_id: m, outcome: 'nothing' });
      expect((await tx.query(`SELECT count(*)::int AS n FROM partner_quote WHERE rfq_id = $1`, [rfq.id])).rows[0].n).toBe(quotesBefore);   // a figure in the words became no quote
      expect((await tx.query(`SELECT filename, status FROM partner_reply_file WHERE reply_id = $1`, [r.replyId])).rows).toEqual([{ filename: 'signed.pdf', status: 'stored' }]);
      expect((await tx.query(`SELECT kind FROM alert WHERE rfq_id = $1 AND user_id = $2`, [rfq.id, w.user])).rows).toEqual([{ kind: 'partner_replied' }]);
      expect((await tx.query(`SELECT passed_on_at FROM rfq WHERE id = $1`, [rfq.id])).rows[0].passed_on_at).toEqual(NOW);   // "after the partner's reply" (decision 38)
      expect((await bookingState(tx, rfq.id, w.user)).legs[0]).toMatchObject({ state: 'reply_in' });
      expect((await bookingState(tx, rfq.id, w.user)).legs[0]!.replies[0]).toMatchObject({ purpose: 'protection', files: [{ filename: 'signed.pdf' }] });
    });
  });
});

describe('a failure after the mail went must not leave it unrecorded (review item 6)', () => {
  it('onMessageSent undoes its own work, writes the audit row booking.hook_failed and returns: the sent mail stays recorded; "I sent it myself" then records the leg', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w);
      await parties(tx, rfq.id, 'person');
      const a = await draftBooking(tx, me(w), leg.id);
      await sendIt(tx, a.messageId);
      // a failure inside the hook (here: the person id reaches the database malformed) would abort the whole transaction without the savepoint
      await onMessageSent(tx, { messageId: a.messageId, rfqId: rfq.id, userId: 'not-a-uuid', kind: 'partner_booking', now: NOW });
      expect((await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [a.messageId])).rows[0].status).toBe('sent');   // the transaction is alive and the sent mail is still there
      expect((await tx.query(`SELECT confirmed_at FROM booking_leg WHERE id = $1`, [leg.id])).rows[0].confirmed_at).toBeNull();
      expect((await tx.query(`SELECT data FROM audit_entry WHERE action = 'booking.hook_failed' AND entity_id = $1`, [a.messageId])).rows[0].data).toMatchObject({ rfq: rfq.id });
      await markBookingSentByHand(tx, me(w), leg.id, NOW);
      expect((await bookingState(tx, rfq.id, w.user)).legs[0]!.state).toBe('confirmed');
    });
  });
});

describe('the narrowed booking guard: the negative cases (second review)', () => {
  const notify = (tx: Tx, rfqId: string, name: string, address: string, source: 'mail' | 'person') => tx.query(
    `INSERT INTO rfq_party (tenant_id, rfq_id, role, name, country, address_text, source, created_by) VALUES (app_current_tenant(), $1, 'notify', $2, 'QA', $3, $4, 'user:test')`, [rfqId, name, address, source]);
  const sendCheck = async (tx: Tx, w: World, rfqId: string, mid: string) => { const r = await prepareSend(tx, { rfqId, messageId: mid, userId: w.user, contentHash: (await draftView(tx, rfqId, mid, NOW))!.hash, now: NOW }); return r.kind === 'refused' ? r.code : r.kind; };
  it('a notify party that is NOT person-checked (read from the customer\'s mail) with a phone or "Attn:" in its note is refused at draft and at Send; with a clean note it is still refused until a person checks it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w);
      await parties(tx, rfq.id, 'person');
      const a = await draftBooking(tx, me(w), leg.id);   // a clean draft first
      expect(await sendCheck(tx, w, rfq.id, a.messageId)).not.toBe('customer_in_partner_message');
      await notify(tx, rfq.id, 'Gulf Notify Co', 'Attn: Mr X, +974 4455 6677', 'mail');   // added later, from the customer's mail
      expect(await sendCheck(tx, w, rfq.id, a.messageId)).toBe('customer_in_partner_message');   // Send: the note is checked whoever checked the party
      await expect(assertNoCustomerBooking(tx, rfq.id, { subject: 's', body: 'b' })).rejects.toMatchObject({ code: 'refused', message: expect.stringContaining('Edit the party on the RFQ first') });
      await tx.query(`UPDATE rfq_party SET address_text = 'Harbour Road' WHERE role = 'notify' AND rfq_id = $1`, [rfq.id]);
      expect(await sendCheck(tx, w, rfq.id, a.messageId)).toBe('booking_blocked');   // clean, but not checked by a person
      await tx.query(`UPDATE rfq_message SET status = 'cancelled' WHERE id = $1`, [a.messageId]);
      await tx.query(`UPDATE booking_leg SET confirmation_message_id = NULL WHERE id = $1`, [leg.id]);
      await expect(draftBooking(tx, me(w), leg.id)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('notify party') });   // draft: the same rule, in plain words
      await tx.query(`UPDATE rfq_party SET address_text = 'Attn: Mr X, +974 4455 6677', source = 'person' WHERE role = 'notify' AND rfq_id = $1`, [rfq.id]);
      await expect(draftBooking(tx, me(w), leg.id)).rejects.toMatchObject({ code: 'refused' });   // even person-checked, a phone or a contact in the note never goes
    });
  });
  it('another party carrying the customer\'s email, a shipper named like the customer, a phone or contact in a party NAME, a short name inside the customer\'s name: refused or allowed exactly as they should', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w);
      await parties(tx, rfq.id, 'person', 'Zebrafinch Trading Company');
      await notify(tx, rfq.id, 'Gulf Notify Co', 'Doha, quillon.pemberton@zebrafinch-trading.example', 'person');
      await expect(draftBooking(tx, me(w), leg.id)).rejects.toMatchObject({ code: 'refused' });   // the email sits in ANOTHER party's note
      await tx.query(`UPDATE rfq_party SET address_text = 'Doha', name = 'Gulf Notify Co +974 4455 6677' WHERE role = 'notify' AND rfq_id = $1`, [rfq.id]);
      await expect(draftBooking(tx, me(w), leg.id)).rejects.toMatchObject({ code: 'refused', message: expect.stringContaining('name of the notify party') });   // a phone number inside a party NAME
      await tx.query(`UPDATE rfq_party SET name = 'Quillon Pemberton' WHERE role = 'notify' AND rfq_id = $1`, [rfq.id]);
      await expect(draftBooking(tx, me(w), leg.id)).rejects.toMatchObject({ code: 'refused' });   // the customer's contact as a party name
      await tx.query(`DELETE FROM rfq_party WHERE role = 'notify' AND rfq_id = $1`, [rfq.id]);
      await draftBooking(tx, me(w), leg.id);   // the shipper named like the customer passes alone
    });
    for (const short of ['Al', 'Trading', 'Zebrafinch']) {
      const w2 = await world(worlds);
      await as(w2, async (tx) => {
        const { rfq, leg } = await won(tx, w2);
        await parties(tx, rfq.id, 'person', short);
        const a = await draftBooking(tx, me(w2), leg.id);
        const body = (await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [a.messageId])).rows[0].body as string;
        // only the rendered block is excepted: the customer's full name elsewhere (any case, split by a zero-width character, split across two lines) is refused
        for (const extra of ['Zebrafinch Trading Company', 'ZEBRAFINCH TRADING COMPANY', 'Zebra\u200Bfinch Trading Company', 'Zebrafinch\nTrading Company', 'Zebrafinch Trad\u00ADing Company']) {
          await expect(assertNoCustomerBooking(tx, rfq.id, { subject: 's', body: `${body}\n${extra}` }), `${short} + ${JSON.stringify(extra)}`).rejects.toMatchObject({ code: 'refused' });
        }
      });
    }
  });
  it('the exception is for the booking confirmation ONLY: a protection message or a partner request with the same rendered party line is refused at Send; a protection document whose FILE NAME names the customer is refused when the draft is made and at Send', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, leg } = await won(tx, w, { protection: 'new_customer' });
      await parties(tx, rfq.id, 'person', 'Zebrafinch Trading Company');
      await doc(tx, w);
      const r = await answerProtection(tx, me(w), leg.id, { answer: 'yes' });
      expect(await sendCheck(tx, w, rfq.id, r.messageId!)).not.toBe('customer_in_partner_message');
      await tx.query(`UPDATE rfq_message SET body = body || E'\nShipper: Zebrafinch Trading Company, CN, 12 Harbour Road, Ningbo' WHERE id = $1`, [r.messageId]);
      expect(await sendCheck(tx, w, rfq.id, r.messageId!)).toBe('customer_in_partner_message');
      const req = (await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, language, partner_id, created_by) VALUES (app_current_tenant(), $1, 'partner_request', 'partner', ARRAY['rates@han-river.test'], 's', E'Rate please\nShipper: Zebrafinch Trading Company, CN, 12 Harbour Road, Ningbo', 'en', $2, 'user:test') RETURNING id`, [rfq.id, leg.partner_id])).rows[0].id as string;
      expect(await sendCheck(tx, w, rfq.id, req)).toBe('customer_in_partner_message');
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const { rfq, leg } = await won(tx, w2, { protection: 'new_customer' });
      const d = await doc(tx, w2);
      await tx.query(`UPDATE company_document SET filename = 'Zebrafinch Trading Company terms.pdf' WHERE id = $1`, [d]);
      await expect(answerProtection(tx, me(w2), leg.id, { answer: 'yes' })).rejects.toMatchObject({ code: 'refused', message: expect.stringContaining('Ask the Owner to rename the document') });
      await tx.query(`UPDATE company_document SET filename = 'Partner-protection.pdf' WHERE id = $1`, [d]);
      const r = await answerProtection(tx, me(w2), leg.id, { answer: 'yes' });
      await tx.query(`UPDATE message_file SET filename = 'Zebrafinch Trading Company terms.pdf' WHERE message_id = $1`, [r.messageId]);
      expect(await sendCheck(tx, w2, rfq.id, r.messageId!)).toBe('customer_in_partner_message');
    });
  });
});
