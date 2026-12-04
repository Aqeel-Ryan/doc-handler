import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';
import { handleInbound, type InboundOutcome } from '../src/service/index.ts';
import type { InboundMail } from '../src/index.ts';

const PLACES = [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------']] as const;
const worlds: string[] = [];
beforeAll(async () => { for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]); });
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [PLACES.map((p) => p[0])]).catch(() => undefined);
  await closeDbs();
});
const NOW = new Date('2026-11-12T08:00:00Z');
let seq = 0;
async function world() {
  const t = await makeCompany('Parties Co'); worlds.push(t);
  const dom = `pt${++seq}-${Math.random().toString(36).slice(2, 7)}.test`;
  const mailbox = await withTenant(appDb(), t, async (tx) => {
    const o = (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, handle, role) VALUES (app_current_tenant(), $1, 'Olivia', 'olivia', 'owner') RETURNING id`, [`olivia@${dom}`])).rows[0].id as string;
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1)`, [dom]);
    await tx.query(`UPDATE company_setting SET common_mailbox_address = $1`, [`rfq@${dom}`]);
    return (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'common', 'imap', $2) RETURNING id`, [o, `rfq@${dom}`])).rows[0].id as string;
  });
  return { t, dom, mailbox };
}
const mail = (w: Awaited<ReturnType<typeof world>>, text: string): InboundMail => {
  seq++;
  return { mailboxId: w.mailbox, providerId: `p${seq}`, messageId: `<m${seq}@test>`, inReplyTo: [], references: [], threadKey: null, from: { address: 'ahmed@abc-trading.test', name: 'ABC Trading' }, replyTo: null, to: [`rfq@${w.dom}`], cc: [], subject: 'Rates please', receivedAt: NOW, text, attachments: [], senderCheck: { verified: true } };
};
const parties = async (w: { t: string }, out: InboundOutcome) => withTenant(appDb(), w.t, async (tx) => (await tx.query(`SELECT role, name, country, address_text, source, read_by FROM rfq_party WHERE rfq_id = $1 ORDER BY role`, [(out as { rfqId: string }).rfqId])).rows);

describe('the parties a mail names become the RFQ\'s parties', () => {
  it('stored from the new text, by rules, the name only; quoted history and "to order" are not', async () => {
    const w = await world();
    const body = 'Please quote 2 x 40HC from Shanghai to Hamad. Cargo: ceramic tiles. FOB.\nConsignee: Al Noor Trading LLC, P.O. Box 55, Doha\nShipper/Exporter: Han River Exports\nNotify party: To order\n\n> Notify: Old Quoted Co\n';
    const out = await handleInbound(appDb(), w.t, mail(w, body), { reader: null, now: NOW });
    expect(out.outcome).toBe('rfq');
    expect(await parties(w, out)).toEqual([
      { role: 'consignee', name: 'Al Noor Trading LLC', country: null, address_text: null, source: 'mail', read_by: 'rules' },
      { role: 'shipper', name: 'Han River Exports', country: null, address_text: null, source: 'mail', read_by: 'rules' },
    ]);
    await withTenant(appDb(), w.t, async (tx) => {
      expect((await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'rfq.parties_read'`)).rows[0].n).toBe(1);
      const notes = (await tx.query(`SELECT assumptions FROM rfq WHERE id = $1`, [(out as { rfqId: string }).rfqId])).rows[0].assumptions as Array<{ field: string }>;
      expect(notes.some((a) => a.field === 'parties')).toBe(true);   // the skipped "to order" is said in the read notes
    });
  });
  it('a mail that names none stores none', async () => {
    const w = await world();
    const out = await handleInbound(appDb(), w.t, mail(w, 'Please quote 2 x 40HC from Shanghai to Hamad. Cargo: ceramic tiles. FOB.'), { reader: null, now: NOW });
    expect(await parties(w, out)).toEqual([]);
  });
});
