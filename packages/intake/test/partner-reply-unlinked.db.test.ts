import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { handleInbound, linkPartnerReply } from '../src/service/index.ts';
import { loadWorkList } from '../src/inbox/index.ts';
import type { InboundMail } from '../src/index.ts';
import { FakeReader, modelAnswer } from './fixtures/ports.ts';

/**
 * "PARTNER REPLY, NOT LINKED" (decision 41): by the rules only, no model, no attachment read, codes stored, until a person LINKS it to one of their own RFQs; the click permits the read.
 */
const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QADOH', 'QA', 'Doha', '1--45---']] as const;
beforeAll(async () => { for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]); });
const tenants: string[] = [];
afterAll(async () => {
  // the lanes point at the shared test places: they go first, or the places cannot go and the next file's cleanup meets them
  for (const t of tenants) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch((e) => console.error('CLEANUP-PARTNER-LINK', e.message));
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch((e) => console.error('CLEANUP-PARTNER-LINK', e.message));
  await closeDbs();
});
const NOW = new Date('2026-11-12T08:00:00Z');
let seq = 0;
async function world() {
  const t = await makeCompany('Partner Link Co');
  tenants.push(t);
  const dom = `pl${Math.random().toString(36).slice(2, 7)}.test`;
  return withTenant(appDb(), t, async (tx) => {
    const user = async (email: string, name: string) => (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, handle, role) VALUES (app_current_tenant(), $1, $2, $3, 'coordinator') RETURNING id`, [email, name, name.split(' ')[0]!.toLowerCase()])).rows[0].id as string;
    const sara = await user(`sara@${dom}`, 'Sara Khan'), omar = await user(`omar@${dom}`, 'Omar Ali');
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1)`, [dom]);
    const box = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2) RETURNING id`, [sara, `sara@${dom}`])).rows[0].id as string;
    await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, contact_name, created_by) VALUES (app_current_tenant(), 'Seaway Lines', 'seaway lines', 'shipping_line', 'CN', ARRAY['rates@seaway.test'], 'en', 'Li', 'test')`);
    return { t, dom, sara, omar, box };
  });
}
const mail = (w: Awaited<ReturnType<typeof world>>, o: Partial<InboundMail>): InboundMail => { seq++; return { mailboxId: w.box, providerId: `pl${seq}`, messageId: `<pl-${seq}@seaway.test>`, inReplyTo: [], references: [], threadKey: `th-${seq}`, from: { address: 'rates@seaway.test', name: 'Seaway' }, replyTo: null, to: [`sara@${w.dom}`], cc: [], subject: 'Rates', receivedAt: NOW, text: '', attachments: [], senderCheck: { verified: true }, ...o }; };

describe('a known partner\'s mail that no RFQ holds', () => {
  it('answering a mail from our domain it is stored as codes and NOT read; the Needs me counts ignore it; only a link by a person lets the partner reader run, on the person\'s own RFQ, once', async () => {
    const w = await world();
    const model = new FakeReader(modelAnswer({ origin: 'Shanghai', destination: 'Doha', container_type: '40HC', container_count: 1, goods: 'tiles' }));
    const made = await handleInbound(appDb(), w.t, mail(w, { from: { address: 'buyer@abc-trading.test', name: 'ABC' }, to: [`sara@${w.dom}`], subject: 'Please quote 1 x 40HC Shanghai to Doha, tiles', text: 'Please quote 1 x 40HC from Shanghai to Doha, FOB, tiles.', messageId: '<cust@abc-trading.test>' }), { reader: model, now: NOW });
    expect(made.outcome).toBe('rfq');
    const rfqId = (made as { rfqId: string }).rfqId;
    const callsBefore = model.calls.length;
    const reply = mail(w, { subject: 'Re: quote request', text: 'All-in USD 2,350 per container, valid until 15 Dec. SECRET-RATE-77', inReplyTo: [`<out-1@${w.dom}>`], references: [`<out-1@${w.dom}>`] });
    const out = await handleInbound(appDb(), w.t, reply, { reader: model, now: NOW, readAttachment: async () => { throw new Error('not before the link'); } });
    expect(out.outcome).toBe('person');
    expect(model.calls.length, 'no model call before the link').toBe(callsBefore);
    await withTenant(appDb(), w.t, async (tx) => {
      const t = (await tx.query(`SELECT kind, signs, from_addr, subject, state FROM triage_item`)).rows[0];
      expect(t).toMatchObject({ kind: 'other', from_addr: null, subject: null, state: 'open' });
      expect(t.signs).toContain('partner_reply_unlinked');
      expect(JSON.stringify((await tx.query(`SELECT * FROM triage_item`)).rows) + JSON.stringify((await tx.query(`SELECT * FROM inbound_ledger`)).rows)).not.toContain('SECRET-RATE-77');
      expect((await tx.query(`SELECT count(*)::int AS n FROM partner_reply`)).rows[0].n).toBe(0);
    });
    const todo = await withTenant(appDb(), w.t, (tx) => loadWorkList(tx, { userId: w.sara, role: 'coordinator' }, { folder: 'needs_me' }));
    expect(todo.possible.strong + todo.possible.other, 'not counted as a Possible RFQ').toBe(0);
    // linking: not someone else's RFQ; not a mail that is no partner reply; then the click lets the reader run
    const seen: string[] = [];
    const hook = async (_tx: unknown, m: InboundMail) => { seen.push(m.subject); return { reason: 'a reply from partner Seaway Lines: read', intent: 'partner_reply' }; };
    await expect(linkPartnerReply(appDb(), w.t, reply, rfqId, w.omar, { onLinkedMail: hook as never })).rejects.toThrow('not_your_rfq');
    await expect(linkPartnerReply(appDb(), w.t, mail(w, { subject: 'other' }), rfqId, w.sara, { onLinkedMail: hook as never })).rejects.toThrow('not_a_partner_reply');
    expect(seen, 'the reader did not run for a refused link').toEqual([]);
    const done = await linkPartnerReply(appDb(), w.t, reply, rfqId, w.sara, { onLinkedMail: hook as never });
    expect(done.reference).toMatch(/^RFQ-/);
    expect(seen).toEqual(['Rates'.replace('Rates', 'Re: quote request')]);
    await withTenant(appDb(), w.t, async (tx) => {
      expect((await tx.query(`SELECT role, direction FROM rfq_mail_ref WHERE rfq_id = $1 AND role = 'partner'`, [rfqId])).rows).toEqual([{ role: 'partner', direction: 'in' }]);
      expect((await tx.query(`SELECT state FROM triage_item`)).rows[0].state).toBe('linked');
    });
    await expect(linkPartnerReply(appDb(), w.t, reply, rfqId, w.sara, { onLinkedMail: hook as never })).rejects.toThrow('not_a_partner_reply');   // once
  });
  it('a known partner who writes a request of its own (no rate) is a Possible RFQ; one who writes nothing that asks is ordinary mail', async () => {
    const w = await world();
    const ask = await handleInbound(appDb(), w.t, mail(w, { subject: 'New enquiry', text: 'Can you ship 20 pallets from Doha to Muscat? How much would it cost?' }), { reader: null, now: NOW });
    expect(ask.outcome).toBe('person');
    await withTenant(appDb(), w.t, async (tx) => expect((await tx.query(`SELECT signs FROM triage_item`)).rows[0].signs).not.toContain('partner_reply_unlinked'));
    expect((await handleInbound(appDb(), w.t, mail(w, { subject: 'Hello', text: 'Happy new year.' }), { reader: null, now: NOW })).outcome).toBe('noise');
  });
});
