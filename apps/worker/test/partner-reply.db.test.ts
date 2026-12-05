// A partner's reply arrives in the company mailbox: it is linked to its RFQ by the reference, stored as that partner's reply (text, capped), its quote is read
// with routing and coverage, and a stranger's mail with a price is never read as a quote. Nothing is sent.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { startReading } from '@spot/mail';
import { createRfq } from '@spot/intake/service';
import { createPartner } from '@spot/sourcing/service';
import { appDb, closeDbs, makeCompany, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { FakeImap, makeCert } from '../../../packages/mail/test/fake-imap.ts';
import { mime, passwordFor } from '../../../packages/mail/test/sync-kit.ts';
import { pollAll } from '../src/intake.ts';

let imap: FakeImap, cert: Awaited<ReturnType<typeof makeCert>>, tenant: string, mailboxId: string, owner: string, ref: string, rfqId: string;
const POLL = () => ({ imap: { ca: cert.cert, env: { ...process.env, MAIL_EXTRA_CA: cert.cert } as NodeJS.ProcessEnv } });
const q = <T>(f: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), tenant, f);

beforeAll(async () => {
  process.env.TRUSTED_AUTH_SERVERS = 'mx.pr.test';   // an IMAP mailbox's own server, as the company would set it
  for (const [code, c, name, fn] of [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------']]) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
  cert = await makeCert(); imap = await new FakeImap(cert).start();
  tenant = await makeCompany('Partner Reply Co');
  mailboxId = randomUUID();
  await q(async (tx) => {
    owner = await makeUser(tx, 'admin');
    await tx.query(`UPDATE company_setting SET common_mailbox_address = 'rfq@pr.test'`);
    await tx.query(`INSERT INTO mailbox (id, tenant_id, user_id, kind, provider, address, status, password_ciphertext, imap_host, imap_port, imap_security, username) VALUES ($1, app_current_tenant(), $2, 'common', 'imap', 'rfq@pr.test', 'connected', $3, 'localhost', $4, 'tls', $5)`, [mailboxId, owner, passwordFor(mailboxId, imap.password), imap.port, imap.username]);
    await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [mailboxId]);
    const r = await createRfq(tx, { source: 'form', actor: 'system:test', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSGH', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } }, assignment: { assigneeId: owner, how: null, note: null } });
    rfqId = r.id; ref = r.reference;
    await createPartner(tx, 'system:test', { name: 'Seaway Lines', emails: ['rates@seaway.test'], kind: 'shipping_line' });
    await startReading(tx, { userId: owner, role: 'admin' }, mailboxId);
  });
});
afterAll(async () => {
  await imap.stop();
  await q(async (tx) => { await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSGH','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

describe('a partner reply by mail', () => {
  it('is stored, its quote read with routing and coverage; a stranger quoting a price is not read; nothing is sent', async () => {
    imap.add(mime({ id: 'p1@seaway', from: 'rates@seaway.test', fromName: 'Seaway Rates', to: 'rfq@pr.test', auth: ['mx.pr.test; dkim=pass header.d=seaway.test; spf=pass; dmarc=pass'], subject: `Re: ${ref} Shanghai to Hamad`, body: 'Dear team, our rate is USD 1,450 per 40HC, direct service, transit 28 days, valid until 31 Dec 2026. Rate is port to port, THC at destination excluded.' }), { at: new Date() });
    imap.add(mime({ id: 'x1@stranger', from: 'someone@unknown.test', fromName: 'Someone', to: 'rfq@pr.test', auth: ['mx.pr.test; dkim=pass header.d=unknown.test; spf=pass; dmarc=pass'], subject: `Re: ${ref} offer`, body: 'We can do USD 900 per 40HC direct, port to port.' }), { at: new Date() });
    expect(await pollAll(appDb(), { reader: null, files: null, poll: POLL() })).toBe(2);
    await q(async (tx) => {
      const rep = (await tx.query(`SELECT outcome, source, truncated, rfq_id FROM partner_reply`)).rows;
      expect(rep).toEqual([{ outcome: 'quote', source: 'mail', truncated: false, rfq_id: rfqId }]);
      const quote = (await tx.query(`SELECT currency, unit, unit_amount::float AS amt, total_amount::float AS total, routing, coverage, transit_days FROM partner_quote`)).rows[0];
      expect(quote).toMatchObject({ currency: 'USD', unit: 'per_container', amt: 1450, total: 2900, routing: 'direct', transit_days: 28 });
      expect(quote.coverage).toMatchObject({ from: 'port', to: 'port' });
      const led = (await tx.query(`SELECT subject, outcome, intent FROM inbound_ledger ORDER BY created_at`)).rows;
      expect(led.map((r) => r.intent)).toEqual(['partner_reply', 'linked']);   // the stranger's mail is only noted
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE status <> 'draft'`)).rows[0].n).toBe(0);
    });
  });
});
