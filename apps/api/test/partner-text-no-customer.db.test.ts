// No-customer-to-partner, as behaviour: an RFQ full of distinctive customer facts (name, contact, email, the customer's own reference, the person who asked inside) goes through EVERY
// writer of partner-facing text in partner-text-writers.ts: start sourcing (English and Arabic partners), the worker's chase, a follow-up, Aqeel's reminder and follow-up, the revised
// requests after the customer changed the RFQ. None of the facts reaches a partner's subject, body or addresses; a person (or Aqeel) who types one into a partner draft is refused.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '@spot/db';
import { applyAmendment } from '@spot/answers/service';
import { EXECUTORS } from '@spot/aqeel/service';
import { chaseTick, draftFollowup, editRequestDraft, pasteReply, startSourcing, SourcingError } from '@spot/sourcing/service';
import {
  addPlaces, appDb, cleanup, CUSTOMER, CUSTOMER_STRINGS, FakeStore, fakeScanner, H, markSent, mkPartner, mkRfq, NOW, quoteRead, readerReturning, route, totalFor, withTenant, world, type World,
} from '../../../packages/sourcing/test/service-kit.ts';
import { PARTNER_TEXT_DELEGATES, PARTNER_TEXT_WRITERS } from './partner-text-writers.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const at = (hours: number) => new Date(NOW.getTime() + hours * H);
const SENTINEL_EMAILS = [CUSTOMER.email, CUSTOMER.requesterEmail].map((e) => e.toLowerCase());

/** Every partner-facing message of the RFQ, whoever wrote it. */
const partnerMessages = (tx: Tx, rfqId: string) => tx.query(`SELECT id, kind, status, subject, body, to_addrs, cc_addrs, created_by FROM rfq_message WHERE rfq_id = $1 AND kind LIKE 'partner\\_%' ORDER BY created_at, id`, [rfqId]).then((r) => r.rows);
function clean(m: { kind: string; subject: string; body: string; to_addrs: string[]; cc_addrs: string[] | null }) {
  const text = `${m.subject}\n${m.body}`.toLowerCase();
  for (const s of CUSTOMER_STRINGS) expect(text, `${m.kind} names "${s}"`).not.toContain(s.toLowerCase());
  for (const a of [...m.to_addrs, ...(m.cc_addrs ?? [])]) expect(SENTINEL_EMAILS, `${m.kind} is addressed to ${a}`).not.toContain(a.toLowerCase());
}
const aqeel = (w: World) => ({ tenantId: w.t, run: <T>(fn: (tx: Tx) => Promise<T>) => as(w, fn), user: { id: w.user, role: 'coordinator' as const }, lang: 'en' as const, now: at(60), own: '', pasted: null, conversationId: randomUUID(), reader: null });
const refused = async (p: Promise<unknown>) => { const e = await p.then(() => null, (x: unknown) => x); expect(e, 'it was not refused').toBeInstanceOf(SourcingError); expect((e as SourcingError).code).toBe('refused'); };

describe('no writer of partner text lets the customer through', () => {
  it('the registry covers the writers this test drives', () => {
    expect(PARTNER_TEXT_WRITERS.map((w) => w.fn).sort()).toEqual(['chaseTick', 'draftFollowup', 'draftForPartners', 'editRequestDraft', 'prepare_reminder']);
    expect(PARTNER_TEXT_DELEGATES.map((w) => w.fn).sort()).toEqual(['applyAmendment', 'polish', 'prepare_partner_followup', 'useTypedWords']);
  });

  it('requests (English and Arabic), the worker\'s reminder, a follow-up, Aqeel\'s reminder and follow-up and the revised requests: no customer fact in any of them', async () => {
    const w = await world(worlds);
    const { rfqId, reference, en } = await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const en = await mkPartner(tx, { name: 'Han River Lines', emails: ['rates@hanriver.example'], routes: [route('CN', 'QA')] });
      const ar = await mkPartner(tx, { name: 'Gulf Crescent Shipping', emails: ['rates@crescent.example'], language: 'ar', routes: [route('CN', 'QA')] });
      // 1. start sourcing: one request per partner
      const res = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
      expect(res.drafted.map((d) => d.partnerId).sort()).toEqual([en, ar].sort());
      for (const d of res.drafted) await markSent(tx, d.messageId, NOW);
      // 2. the worker's chase drafts a reminder for each partner who has not answered
      expect((await chaseTick(tx, at(49))).reminded).toBe(2);
      // 3. a reply from one partner, then a follow-up asking for what it left out
      const rep = await pasteReply(tx, `user:${w.user}`, rfq.id, en, 'USD 1850 per 40HC', { readReply: readerReturning(quoteRead({ valid_until: null, carrier: null })), store: new FakeStore(), scanner: fakeScanner, totalFor, reader: null, now: at(50) });
      await draftFollowup(tx, `user:${w.user}`, rep.replyId, undefined, rfq.id);
      // the reminders the chase drafted are withdrawn for the partner who answered; send the Arabic one so Aqeel may draft the next
      await tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = $2 WHERE rfq_id = $1 AND kind = 'partner_reminder' AND status = 'draft'`, [rfq.id, at(50)]);
      return { rfqId: rfq.id, reference: rfq.reference, en };
    });
    // 4. Aqeel: a reminder to the partner still holding a request, and a follow-up to the one who replied
    const r1 = await EXECUTORS.prepare_reminder(aqeel(w), { ref: reference, to: 'partner' });
    expect(r1.drafts?.[0]?.kind).toBe('partner_reminder');
    const r2 = await EXECUTORS.prepare_partner_followup(aqeel(w), { ref: reference, partner: 'Han River Lines' });
    expect(r2.drafts?.[0]?.kind).toBe('partner_followup');
    // 5. the customer changed the RFQ: the requests are revised (new drafts)
    const revised = await as(w, async (tx) => {
      await tx.query(`UPDATE rfq_message SET status = 'cancelled' WHERE rfq_id = $1 AND kind IN ('partner_reminder', 'partner_followup') AND status = 'draft'`, [rfqId]);
      const p = (await tx.query(`INSERT INTO amendment_proposal (tenant_id, rfq_id, kind, changes) VALUES (app_current_tenant(), $1, 'change', $2) RETURNING id`, [rfqId, JSON.stringify({ containers: { from: 2, to: 3 } })])).rows[0].id as string;
      return applyAmendment(tx, `user:${w.user}`, rfqId, p, at(70));
    });
    expect(revised.newDrafts).toBe(2);

    const all = await as(w, (tx) => partnerMessages(tx, rfqId));
    const kinds = new Set(all.map((m) => m.kind));
    expect([...kinds].sort()).toEqual(['partner_followup', 'partner_reminder', 'partner_request']);
    expect(all.filter((m) => m.created_by === `user:${w.user}` && m.kind === 'partner_request').length).toBeGreaterThanOrEqual(4);   // the first requests and the revised ones
    expect(all.some((m) => /[؀-ۿ]/.test(m.body))).toBe(true);   // the Arabic partner's request is in Arabic
    for (const m of all) clean(m);
    expect(en).toBeTruthy();
  });

  it('a person or Aqeel who types a customer fact into a partner draft is refused, for every fact, and the draft is left as it was', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const p = await mkPartner(tx, { name: 'Han River Lines', emails: ['rates@hanriver.example'], routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
      const mid = drafted[0]!.messageId;
      const before = (await tx.query(`SELECT subject, body FROM rfq_message WHERE id = $1`, [mid])).rows[0];
      for (const s of [CUSTOMER.name, CUSTOMER.contact, CUSTOMER.email, CUSTOMER.ref, CUSTOMER.requester, CUSTOMER.requesterEmail]) {
        await tx.query('SAVEPOINT s');
        await refused(editRequestDraft(tx, `user:${w.user}`, mid, { body: `${before.body}\n\nThis is for ${s}.` }, rfq.id));
        await tx.query('ROLLBACK TO SAVEPOINT s');
        await tx.query('SAVEPOINT s');
        await refused(editRequestDraft(tx, `user:${w.user}`, mid, { subject: `Rates for ${s}` }, rfq.id));
        await tx.query('ROLLBACK TO SAVEPOINT s');
      }
      for (const to of [CUSTOMER.email, CUSTOMER.requesterEmail]) {
        await tx.query('SAVEPOINT s');
        await refused(editRequestDraft(tx, `user:${w.user}`, mid, { to: [to], manual: true }, rfq.id));
        await tx.query('ROLLBACK TO SAVEPOINT s');
      }
      expect((await tx.query(`SELECT subject, body FROM rfq_message WHERE id = $1`, [mid])).rows[0]).toEqual(before);
      // a follow-up in the person's own words that names the customer is refused too
      await markSent(tx, mid, NOW);
      const rep = await pasteReply(tx, `user:${w.user}`, rfq.id, p, 'USD 1850 per 40HC', { readReply: readerReturning(quoteRead()), store: new FakeStore(), scanner: fakeScanner, totalFor, reader: null, now: at(5) });
      await tx.query('SAVEPOINT s');
      await refused(draftFollowup(tx, `user:${w.user}`, rep.replyId, `Please confirm for ${CUSTOMER.contact} (${CUSTOMER.ref}).`, rfq.id));
      await tx.query('ROLLBACK TO SAVEPOINT s');
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_followup'`, [rfq.id])).rows[0].n).toBe(0);
    });
  });
});
