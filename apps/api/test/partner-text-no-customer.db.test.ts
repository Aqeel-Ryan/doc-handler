// No-customer-to-partner, as behaviour: an RFQ full of distinctive customer facts (name, contact, email, the customer's own reference, the person who asked inside) goes through EVERY
// writer of partner-facing text in partner-text-writers.ts: start sourcing (English and Arabic partners), the worker's chase, a follow-up, Aqeel's reminder and follow-up, the revised
// requests after the customer changed the RFQ. None of the facts reaches a partner's subject, body or addresses; a person (or Aqeel) who types one into a partner draft is refused.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '@spot/db';
import { applyAmendment } from '@spot/answers/service';
import { EXECUTORS } from '@spot/aqeel/service';
import { assertNoCustomer, chaseTick, draftFollowup, draftPartnerThreadReply, editRequestDraft, pasteReply, startSourcing, SourcingError } from '@spot/sourcing/service';
import {
  addPlaces, appDb, cleanup, CUSTOMER, CUSTOMER_STRINGS, FakeStore, fakeScanner, H, markSent, mkPartner, mkRfq, NOW, quoteRead, readerReturning, route, totalFor, withTenant, world, type World,
} from '../../../packages/sourcing/test/service-kit.ts';
import { PARTNER_TEXT_DELEGATES, PARTNER_TEXT_WRITERS } from './partner-text-writers.ts';
import { draftView, prepareSend, refreshFooter } from '@spot/quoting/send';
import { makeRfqMailDraft } from '@spot/intake/inbox';
import { upsertQuestionsDraft } from '@spot/intake/service';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const at = (hours: number) => new Date(NOW.getTime() + hours * H);
const SENTINEL_EMAILS = [CUSTOMER.email, CUSTOMER.requesterEmail].map((e) => e.toLowerCase());

/** Every partner-facing message of the RFQ, whoever wrote it. */
const partnerMessages = (tx: Tx, rfqId: string) => tx.query(`SELECT id, kind, status, subject, body, to_addrs, cc_addrs, created_by, footer_user_id, footer_version, footer_text, footer_html FROM rfq_message WHERE rfq_id = $1 AND kind LIKE 'partner\\_%' ORDER BY created_at, id`, [rfqId]).then((r) => r.rows);
/** The footer is part of the partner text (decision 36): the no-customer check covers the subject, the body AND the footer's text and HTML. */
function clean(m: { kind: string; subject: string; body: string; to_addrs: string[]; cc_addrs: string[] | null; footer_text?: string | null; footer_html?: string | null }) {
  const text = `${m.subject}\n${m.body}\n${m.footer_text ?? ''}\n${m.footer_html ?? ''}`.toLowerCase();
  for (const s of CUSTOMER_STRINGS) expect(text, `${m.kind} names "${s}"`).not.toContain(s.toLowerCase());
  for (const a of [...m.to_addrs, ...(m.cc_addrs ?? [])]) expect(SENTINEL_EMAILS, `${m.kind} is addressed to ${a}`).not.toContain(a.toLowerCase());
}
const aqeel = (w: World) => ({ tenantId: w.t, run: <T>(fn: (tx: Tx) => Promise<T>) => as(w, fn), user: { id: w.user, role: 'coordinator' as const }, lang: 'en' as const, now: at(60), own: '', pasted: null, conversationId: randomUUID(), reader: null });
const refused = async (p: Promise<unknown>) => { const e = await p.then(() => null, (x: unknown) => x); expect(e, 'it was not refused').toBeInstanceOf(SourcingError); expect((e as SourcingError).code).toBe('refused'); };


const setFooterTx = (tx: Tx, w: World, lines: string[]) => tx.query(
  `INSERT INTO user_footer (tenant_id, user_id, text_lines) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id, user_id) DO UPDATE SET text_lines = EXCLUDED.text_lines, version = user_footer.version + 1`, [w.user, lines]);

describe('no writer of partner text lets the customer through', () => {
  it('the registry covers the writers this test drives', () => {
    // the three After Won writers (round 2.3) need a WON RFQ, its leg and the company document: they are driven with the same distinctive customer facts in packages/outcome/test/booking.db.test.ts (the protection and booking texts) and apps/api/test/booking-api.db.test.ts (at Send)
    expect(PARTNER_TEXT_WRITERS.map((w) => w.fn).sort()).toEqual(['answerProtection', 'chaseTick', 'draftBooking', 'draftFollowup', 'draftForPartners', 'draftPartnerThreadReply', 'editRequestDraft', 'prepare_reminder', 'refreshProtectionDraft']);
    expect(PARTNER_TEXT_DELEGATES.map((w) => w.fn).sort()).toEqual(['applyAmendment', 'polish', 'prepare_partner_followup', 'useTypedWords']);
  });

  /** Every partner writer, one after the other, on one RFQ full of customer facts. */
  async function driveAllPartnerWriters(w: World) {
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
    return { rfqId, en };
  }

  it('requests (English and Arabic), the worker\'s reminder, a follow-up, Aqeel\'s reminder and follow-up and the revised requests: no customer fact in any of them', async () => {
    const w = await world(worlds);
    const { rfqId, en } = await driveAllPartnerWriters(w);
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

  it('a reply from the inbox to a partner\'s mail (step 3c) is refused when its subject or addresses name the customer, and leaves no draft; a clean one is an empty draft', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const p = await mkPartner(tx, { name: 'Han River Lines', emails: ['rates@hanriver.example'], routes: [route('CN', 'QA')] });
      const box = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'google', $2) RETURNING id`, [w.user, `me-${randomUUID().slice(0, 6)}@own.test`])).rows[0].id as string;
      const base = { rfqId: rfq.id, userId: w.user, actor: `user:${w.user}`, partnerId: p, senderMailboxId: box, senderAddress: 'me@own.test', kind: 'reply' as const };
      const mail = (subject: string, from = 'rates@hanriver.example') => ({ from: { name: null, address: from }, to: [{ name: null, address: 'me@own.test' }], cc: [], subject, messageIdHeader: '<p1@hanriver.example>', references: [] });
      for (const s of [CUSTOMER.name, CUSTOMER.contact, CUSTOMER.email, CUSTOMER.ref, CUSTOMER.requester, CUSTOMER.requesterEmail]) {
        await tx.query('SAVEPOINT s');
        await refused(draftPartnerThreadReply(tx, { ...base, source: mail(`Rates for ${s}`) }));
        await tx.query('ROLLBACK TO SAVEPOINT s');
      }
      for (const a of [CUSTOMER.email, CUSTOMER.requesterEmail]) {
        await tx.query('SAVEPOINT s');
        await refused(draftPartnerThreadReply(tx, { ...base, source: mail('Rates', a) }));
        await tx.query('ROLLBACK TO SAVEPOINT s');
      }
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_followup'`, [rfq.id])).rows[0].n).toBe(0);
      const ok = await draftPartnerThreadReply(tx, { ...base, source: mail('RE: Rate request') });
      const m = (await tx.query(`SELECT kind, status, to_addrs, cc_addrs, subject, body, in_reply_to, partner_id, mailbox_id FROM rfq_message WHERE id = $1`, [ok.messageId])).rows[0];
      expect(m).toMatchObject({ kind: 'partner_followup', status: 'draft', to_addrs: ['rates@hanriver.example'], cc_addrs: [], subject: 'Re: Rate request', body: '', in_reply_to: '<p1@hanriver.example>', partner_id: p, mailbox_id: box });
      clean(m);
    });
  });

  // ── decision 36: the footer is the user's own and is part of the partner text ──
  const FOOTER = ['Sara Coordinator', 'Gulf Forwarding Co W.L.L.', '+974 4400 0000'];
  const setFooter = (w: World, lines: string[]) => as(w, (tx) => tx.query(
    `INSERT INTO user_footer (tenant_id, user_id, text_lines) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id, user_id) DO UPDATE SET text_lines = EXCLUDED.text_lines, version = user_footer.version + 1`, [w.user, lines]));

  it('WITH a footer present, EVERY partner writer stamps the user\'s own footer on its draft (the worker\'s too: the RFQ\'s coordinator), and no customer fact reaches the subject, the body OR the footer', async () => {
    const w = await world(worlds);
    await setFooter(w, FOOTER);
    const { rfqId } = await driveAllPartnerWriters(w);
    const all = await as(w, (tx) => partnerMessages(tx, rfqId));
    expect(new Set(all.map((m) => m.kind))).toEqual(new Set(['partner_followup', 'partner_reminder', 'partner_request']));
    for (const m of all) {
      expect(m.footer_version, `${m.kind} (${m.created_by}) has no footer`).toBe(1);
      expect(m.footer_user_id, m.kind).toBe(w.user);
      expect(m.footer_text, m.kind).toBe(FOOTER.join('\n'));
      expect(m.footer_html, m.kind).toContain('Gulf Forwarding Co W.L.L.');
      clean(m);   // subject, body AND the footer's text and HTML: none holds a customer fact
    }
    // the worker\'s reminders and the Aqeel and amendment ones are all in the list above
    expect(all.some((m) => m.created_by === 'system:sourcing' && m.kind === 'partner_reminder')).toBe(true);
    expect(all.some((m) => m.created_by === `user:${w.user}` && m.kind === 'partner_followup')).toBe(true);
  });

  it('a person with NO footer: no snapshot on any partner draft', async () => {
    const w = await world(worlds);
    const { rfqId } = await driveAllPartnerWriters(w);
    for (const m of await as(w, (tx) => partnerMessages(tx, rfqId))) expect([m.footer_version, m.footer_text, m.footer_html], m.kind).toEqual([null, null, null]);
  });

  it('a footer the USER typed that holds the customer\'s name is the user\'s own text, and it is part of the partner text: Send refuses it (422 customer_in_partner_message), a refresh refuses it, and nothing is changed', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await mkPartner(tx, { name: 'Han River Lines', emails: ['rates@hanriver.example'], routes: [route('CN', 'QA')] });
      await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2, true)`, [w.user, `me-${randomUUID().slice(0, 6)}@own.test`]);
      await setFooterTx(tx, w, ['Sara Coordinator', `Looking after ${CUSTOMER.name}`]);
      const { drafted } = await startSourcing(tx, `user:${w.user}`, rfq.id, { now: NOW });
      const mid = drafted[0]!.messageId;
      // the generated words are clean (the guard of this writer is "generated"); the footer is the user's own text, so the check at Send looks at it too
      const v = (await draftView(tx, rfq.id, mid, NOW, w.user))!;
      expect(v.footer?.text).toContain(CUSTOMER.name);
      const refused = await prepareSend(tx, { rfqId: rfq.id, messageId: mid, userId: w.user, contentHash: v.hash, now: NOW });
      expect(refused).toMatchObject({ kind: 'refused', status: 422, code: 'customer_in_partner_message' });
      expect((await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [mid])).rows[0].status).toBe('draft');   // nothing was claimed
      // the footer alone is checked by the same guard the Send route uses
      await tx.query('SAVEPOINT s');
      await expect(assertNoCustomer(tx, rfq.id, ['Rates', 'Hello', v.footer!.text], ['rates@hanriver.example'])).rejects.toBeInstanceOf(SourcingError);
      await tx.query('ROLLBACK TO SAVEPOINT s');
      // refreshing the draft with that footer is refused too, and the draft is left as it was
      const before = (await tx.query(`SELECT footer_version, footer_text FROM rfq_message WHERE id = $1`, [mid])).rows[0];
      expect(await refreshFooter(tx, { rfqId: rfq.id, messageId: mid, userId: w.user })).toMatchObject({ kind: 'customer_in_footer' });
      expect((await tx.query(`SELECT footer_version, footer_text FROM rfq_message WHERE id = $1`, [mid])).rows[0]).toEqual(before);
      // the user fixes the footer: the refresh works and the draft sends its checks again
      await setFooterTx(tx, w, ['Sara Coordinator', 'Gulf Forwarding Co W.L.L.']);
      expect(await refreshFooter(tx, { rfqId: rfq.id, messageId: mid, userId: w.user })).toEqual({ kind: 'ok' });
      const v2 = (await draftView(tx, rfq.id, mid, NOW, w.user))!;
      expect(v2.footer?.text).toBe('Sara Coordinator\nGulf Forwarding Co W.L.L.');
      const ok = await prepareSend(tx, { rfqId: rfq.id, messageId: mid, userId: w.user, contentHash: v2.hash, now: NOW });
      expect(ok.kind === 'refused' ? ok.code : ok.kind).not.toBe('customer_in_partner_message');
    });
  });

  it('the customer-side writers stamp too: the questions draft, a reply and a forward made from the inbox; the person\'s own footer, never another person\'s', async () => {
    const w = await world(worlds);
    await setFooter(w, FOOTER);
    const other = await as(w, async (tx) => (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role, handle) VALUES (app_current_tenant(), $1, 'Omar Other', 'coordinator', 'omar') RETURNING id`, [`omar-${randomUUID().slice(0, 6)}@x.test`])).rows[0].id as string);
    await as(w, (tx) => tx.query(`INSERT INTO user_footer (tenant_id, user_id, text_lines) VALUES (app_current_tenant(), $1, ARRAY['Omar Other Footer'])`, [other]));
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await tx.query(`UPDATE rfq SET open_questions = $2 WHERE id = $1`, [rfq.id, JSON.stringify([{ text: 'What is the cargo weight?' }])]);
      const qid = (await upsertQuestionsDraft(tx, rfq.id, 'system:intake'))!;
      const box = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'google', $2) RETURNING id`, [w.user, `me-${randomUUID().slice(0, 6)}@own.test`])).rows[0].id as string;
      const src = { from: { name: null, address: CUSTOMER.email }, to: [{ name: null, address: 'me@own.test' }], cc: [], subject: 'Rate request', messageIdHeader: '<c1@zebrafinch.example>', references: [], fromCommon: false };
      const common = { rfqId: rfq.id, userId: w.user, actor: `user:${w.user}`, senderMailboxId: box, senderAddress: 'me@own.test', commonAddress: null, source: src };
      const reply = await makeRfqMailDraft(tx, { ...common, kind: 'reply' });
      const fwd = await makeRfqMailDraft(tx, { ...common, kind: 'forward' });
      const rows = (await tx.query(`SELECT id, kind, footer_user_id, footer_version, footer_text FROM rfq_message WHERE id = ANY($1)`, [[qid, reply.messageId, fwd.messageId]])).rows;
      expect(rows.map((r) => r.kind).sort()).toEqual(['customer_questions', 'customer_reply', 'rfq_forward']);
      for (const r of rows) { expect(r.footer_user_id, r.kind).toBe(w.user); expect(r.footer_text, r.kind).toBe(FOOTER.join('\n')); expect(r.footer_text).not.toContain('Omar'); }
      // another person's draft: the footer is THAT person's
      const mine = await makeRfqMailDraft(tx, { ...common, userId: other, actor: `user:${other}`, kind: 'reply' });
      expect((await tx.query(`SELECT footer_user_id, footer_text FROM rfq_message WHERE id = $1`, [mine.messageId])).rows[0]).toEqual({ footer_user_id: other, footer_text: 'Omar Other Footer' });
    });
  });

});
