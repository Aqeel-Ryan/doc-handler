import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { handleInbound, type MoodHook } from '../src/service/index.ts';
import type { InboundMail } from '../src/index.ts';

// Urgency and mood (decision 37 item 3), the wiring: the intake hands a CUSTOMER mail that is linked to an RFQ to the mood hook, once, with the number of earlier customer mails and the rfq_mail_ref id.
// Never for a partner, a colleague, a mail we sent or mail on no RFQ; a failing hook never breaks the intake. (The hook here is a spy: the intake imports nothing of the reader.)
const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------']] as const;
beforeAll(async () => { for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]); });
const worlds: string[] = [];
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined);
  await closeDbs();
});

const NOW = new Date('2026-11-12T08:00:00Z');
const BODY = 'Dear team,\nPlease quote 2 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 24 tons, ready 20 December 2026. FOB.\nRegards';
interface World { dom: string; t: string; commonId: string; saraBox: string }
let n = 0;
async function world(): Promise<World> {
  const t = await makeCompany('Mood Wiring Co');
  worlds.push(t);
  const dom = `mw${++n}-${Math.random().toString(36).slice(2, 7)}.test`;
  return withTenant(appDb(), t, async (tx) => {
    const user = async (email: string, name: string, role = 'coordinator') => (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`, [email, name, role])).rows[0].id as string;
    const owner = await user(`olivia@${dom}`, 'Olivia Owner', 'owner'), sara = await user(`sara@${dom}`, 'Sara Khan');
    await tx.query(`UPDATE company_setting SET common_mailbox_address = $1`, [`rfq@${dom}`]);
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1)`, [dom]);
    await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails) VALUES (app_current_tenant(), 'Seaway', 'seaway', $1)`, [['rates@seaway.test']]);
    const mb = async (u: string, kind: string, a: string) => (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, $2, 'imap', $3) RETURNING id`, [u, kind, a])).rows[0].id as string;
    return { dom, t, commonId: await mb(owner, 'common', `rfq@${dom}`), saraBox: await mb(sara, 'personal', `sara@${dom}`) };
  });
}
let seq = 0;
const mailOf = (w: World, o: Partial<InboundMail> = {}): InboundMail => {
  seq++;
  return { mailboxId: w.commonId, providerId: `p${seq}`, messageId: `<m${seq}@test>`, inReplyTo: [], references: [], threadKey: `thread-${seq}`, from: { address: 'ahmed@abc-trading.test', name: 'ABC Trading' }, replyTo: null, to: [`rfq@${w.dom}`], cc: [], subject: 'Rates please', receivedAt: NOW, text: BODY, attachments: [], senderCheck: { verified: true }, ...o };
};
type Call = Parameters<MoodHook>[1];
const spy = (o: { fail?: boolean } = {}) => { const calls: Call[] = []; const hook: MoodHook = async (_tx, i) => { calls.push(i); if (o.fail) throw new Error('the reader failed'); }; return { calls, hook }; };
const refId = (w: World, providerId: string) => withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT id FROM rfq_mail_ref WHERE provider_id = $1`, [providerId])).rows[0]?.id as string | undefined);

describe('the mood hook: called once for a customer mail that is on an RFQ, and for nothing else', () => {
  it('a new RFQ\'s first mail (role customer, direction in): earlier customer mails 0, the rfq_mail_ref id, the plain text as the provider gave it', async () => {
    const w = await world();
    const s = spy();
    const m = mailOf(w, { text: `${BODY}\nThis is urgent.\n> quoted old words` });
    const out = await handleInbound(appDb(), w.t, m, { reader: null, now: NOW, mood: s.hook });
    if (out.outcome !== 'rfq') throw new Error(out.outcome);
    expect(s.calls).toEqual([{ rfqId: out.rfqId, mailRef: await refId(w, m.providerId), mailText: m.text, earlierCustomerMails: 0 }]);   // the quoted line is still there: readMood cuts it itself
  });

  it('a later customer mail on the RFQ: earlier customer mails counts the ones already linked, not this one; the same mail handled again is not read again', async () => {
    const w = await world();
    const first = mailOf(w, { threadKey: 'conv-1' });
    const out = await handleInbound(appDb(), w.t, first, { reader: null, now: NOW });
    if (out.outcome !== 'rfq') throw new Error(out.outcome);
    const s = spy();
    const second = mailOf(w, { threadKey: 'conv-1', subject: 'Re: Rates please', text: 'Any news?' }), third = mailOf(w, { threadKey: 'conv-1', subject: 'Re: Rates please', text: 'Second reminder, please answer.' });
    for (const m of [second, third]) expect((await handleInbound(appDb(), w.t, m, { reader: null, now: NOW, mood: s.hook })).outcome).toBe('handled');
    expect(s.calls.map((c) => [c.rfqId, c.earlierCustomerMails, c.mailText])).toEqual([[out.rfqId, 1, 'Any news?'], [out.rfqId, 2, 'Second reminder, please answer.']]);
    expect(s.calls.map((c) => c.mailRef)).toEqual([await refId(w, second.providerId), await refId(w, third.providerId)]);
    // the same mail again (a mailbox that hands it over twice): linked already, so not read again
    await handleInbound(appDb(), w.t, second, { reader: null, now: NOW, mood: s.hook }).catch(() => undefined);
    expect(s.calls.length).toBe(2);
  });

  it('never for a partner, a colleague, or mail that is on no RFQ (ordinary mail, a Possible RFQ)', async () => {
    const w = await world();
    const out = await handleInbound(appDb(), w.t, mailOf(w, { threadKey: 'conv-2' }), { reader: null, now: NOW });
    if (out.outcome !== 'rfq') throw new Error(out.outcome);
    const s = spy();
    for (const from of ['rates@seaway.test', `olivia@${w.dom}`]) expect((await handleInbound(appDb(), w.t, mailOf(w, { threadKey: 'conv-2', from: { address: from, name: 'X' }, subject: 'Re: Rates please', text: 'URGENT: urgent urgent' }), { reader: null, now: NOW, mood: s.hook })).outcome).toBe('handled');
    expect((await handleInbound(appDb(), w.t, mailOf(w, { subject: 'Lunch on Thursday?', text: 'URGENT lunch', from: { address: 'friend@elsewhere.test', name: 'F' } }), { reader: null, now: NOW, mood: s.hook })).outcome).toBe('noise');
    // a Possible RFQ (a sign, not read as an RFQ): no RFQ, so no reading
    const possible = await handleInbound(appDb(), w.t, mailOf(w, { subject: 'Quotation 1x20GP', text: 'See the attachment please. Urgent.', from: { address: 'stranger@elsewhere.test', name: 'S' }, senderCheck: { verified: false } }), { reader: null, now: NOW, mood: s.hook });
    expect(possible.outcome).not.toBe('rfq');
    expect(s.calls).toEqual([]);
  });

  it('a hook that throws changes nothing and never breaks the intake: the mail is still linked and the outcome is as without a hook', async () => {
    const w = await world();
    const bad = spy({ fail: true });
    const first = mailOf(w, { threadKey: 'conv-3' });
    const out = await handleInbound(appDb(), w.t, first, { reader: null, now: NOW, mood: bad.hook });
    if (out.outcome !== 'rfq') throw new Error(out.outcome);
    const second = mailOf(w, { threadKey: 'conv-3', subject: 'Re: Rates please', text: 'Urgent please' });
    expect((await handleInbound(appDb(), w.t, second, { reader: null, now: NOW, mood: bad.hook })).outcome).toBe('handled');
    expect(bad.calls.length).toBe(2);
    expect(await refId(w, first.providerId)).toBeTruthy();
    expect(await refId(w, second.providerId)).toBeTruthy();
    await withTenant(appDb(), w.t, async (tx) => { expect((await tx.query(`SELECT count(*)::int AS n FROM rfq WHERE id = $1`, [out.rfqId])).rows[0].n).toBe(1); });
  });
});
