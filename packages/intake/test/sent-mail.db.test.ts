import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { handleInbound } from '../src/service/index.ts';
import { waitingOn } from '../src/inbox/social.ts';
import type { InboundMail } from '../src/index.ts';
import { FakeReader, modelAnswer } from './fixtures/ports.ts';

/**
 * SENT MAIL (owner's G4, 5 Dec 2026): a mail read from the Sent folder (the coordinator answered from Outlook, Gmail or their own client) may only be LINKED to an RFQ we already hold. It never creates an
 * RFQ and never a Possible RFQ, whatever its sender address is (an alias gets past the own-mail rule). Linked, it is recorded as role "sent", direction "out"; nothing reads it, nobody is alerted, and
 * "who is waiting on whom" turns to the customer. The three providers differ only in how the reader marks the mail as sent (see sync-sent.unit.test.ts); from there the path is the same.
 */
const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QADOH', 'QA', 'Doha', '1--45---']] as const;
beforeAll(async () => { for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]); });
afterAll(async () => { await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined); await closeDbs(); });

const NOW = new Date('2026-11-12T08:00:00Z');
let seq = 0;
async function world() {
  const t = await makeCompany('Sent Co');
  const dom = `sent${Math.random().toString(36).slice(2, 7)}.test`;
  return withTenant(appDb(), t, async (tx) => {
    const sara = (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, handle, role) VALUES (app_current_tenant(), $1, 'Sara', 'sara', 'coordinator') RETURNING id`, [`sara@${dom}`])).rows[0].id as string;
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1)`, [dom]);
    const box = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2) RETURNING id`, [sara, `sara@${dom}`])).rows[0].id as string;
    return { t, dom, sara, box };
  });
}
const mail = (w: Awaited<ReturnType<typeof world>>, o: Partial<InboundMail>): InboundMail => { seq++; return { mailboxId: w.box, providerId: `s${seq}`, messageId: `<sent-${seq}@test>`, inReplyTo: [], references: [], threadKey: `th-${seq}`, from: { address: 'ahmed@abc-trading.test', name: 'ABC' }, replyTo: null, to: [`sara@${w.dom}`], cc: [], subject: 'x', receivedAt: NOW, text: '', attachments: [], senderCheck: { verified: true }, ...o }; };

describe('Sent mail is only ever linked', () => {
  it('an unlinked Sent mail that reads like a clear RFQ, from an alias, makes nothing at all; a linked one is recorded as ours and turns the wait to the customer', async () => {
    const w = await world();
    const reader = new FakeReader(modelAnswer({ origin: 'Shanghai', destination: 'Doha', container_type: '40HC', container_count: 1, goods: 'tiles' }));
    const first = await handleInbound(appDb(), w.t, mail(w, { subject: 'Please quote 1 x 40HC Shanghai to Doha, tiles', text: 'Please quote 1 x 40HC from Shanghai to Doha, FOB, tiles.', messageId: '<cust-1@abc-trading.test>', threadKey: 'conv-1' }), { reader, now: NOW });
    expect(first.outcome).toBe('rfq');
    const rfqId = (first as { rfqId: string }).rfqId;
    const before = await withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT (SELECT count(*)::int FROM rfq) AS rfqs, (SELECT count(*)::int FROM triage_item) AS triage, (SELECT count(*)::int FROM alert) AS alerts`)).rows[0]);
    expect((await waitingOn0(w, rfqId)).customerWaitingOnUs).not.toBeNull();

    // 1. Sent mail from an ALIAS (not the mailbox address), a clear request, on no RFQ: ordinary; nothing written
    const sentAlone = await handleInbound(appDb(), w.t, mail(w, { sent: true, from: { address: `alias-${w.dom}@elsewhere.test`, name: 'Sara' }, subject: 'Please quote 2 x 40HC Shanghai to Doha', text: 'Please quote 2 x 40HC from Shanghai to Doha, FOB.', to: ['buyer@other.test'], threadKey: 'conv-other' }), { reader, now: NOW });
    expect(sentAlone.outcome).toBe('noise');
    // 2. Sent mail in the RFQ's conversation (answered from Outlook): linked as ours
    const later = new Date(NOW.getTime() + 3600_000);
    const answer = await handleInbound(appDb(), w.t, mail(w, { sent: true, from: { address: `sara@${w.dom}`, name: 'Sara' }, to: ['ahmed@abc-trading.test'], subject: 'Re: Please quote 1 x 40HC Shanghai to Doha, tiles', text: 'Dear Ahmed, the rate is on its way.', inReplyTo: ['<cust-1@abc-trading.test>'], references: ['<cust-1@abc-trading.test>'], threadKey: 'conv-1', receivedAt: later }), { reader, now: later, onLinkedMail: async () => { throw new Error('a sent mail must not reach the linked-mail readers'); } });
    expect(answer.outcome).toBe('handled');
    await withTenant(appDb(), w.t, async (tx) => {
      const after = (await tx.query(`SELECT (SELECT count(*)::int FROM rfq) AS rfqs, (SELECT count(*)::int FROM triage_item) AS triage, (SELECT count(*)::int FROM alert) AS alerts`)).rows[0];
      expect(after).toEqual(before);   // no new RFQ, no Possible RFQ, no alert
      expect((await tx.query(`SELECT role, direction FROM rfq_mail_ref WHERE rfq_id = $1 AND role = 'sent'`, [rfqId])).rows).toEqual([{ role: 'sent', direction: 'out' }]);
      const wt = await waitingOn(tx, rfqId);
      expect(wt.customerWaitingOnUs).toBeNull();
      expect(wt.usWaitingOnCustomer).not.toBeNull();   // "who is waiting on whom" changed: the customer now waits on nobody, we wait on the customer
    });
  });
});
async function waitingOn0(w: { t: string }, rfqId: string) { return withTenant(appDb(), w.t, (tx) => waitingOn(tx, rfqId)); }
