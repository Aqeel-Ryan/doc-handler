// "Start reading" with a look-back of 3 days: old mail is read by every normal rule (link-first, the duplicate guard, the ledger), mail older than the window is not read,
// and nothing is sent: only drafts exist afterwards.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { startReading } from '@spot/mail';
import { appDb, closeDbs, makeCompany, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { FakeImap, makeCert } from '../../../packages/mail/test/fake-imap.ts';
import { mime, passwordFor } from '../../../packages/mail/test/sync-kit.ts';
import { pollAll } from '../src/intake.ts';

let imap: FakeImap, cert: Awaited<ReturnType<typeof makeCert>>, tenant: string, mailboxId: string, owner: string;
const days = (n: number) => new Date(Date.now() - n * 86_400_000);
const POLL = () => ({ imap: { ca: cert.cert, env: { ...process.env, MAIL_EXTRA_CA: cert.cert } as NodeJS.ProcessEnv } });
const q = <T>(f: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), tenant, f);

beforeAll(async () => {
  for (const [code, c, name, fn] of [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------']]) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
  cert = await makeCert(); imap = await new FakeImap(cert).start();
  tenant = await makeCompany('Lookback Co');
  mailboxId = randomUUID();
  await q(async (tx) => {
    owner = await makeUser(tx, 'admin');
    await tx.query(`UPDATE company_setting SET common_mailbox_address = 'rfq@lb.test'`);
    await tx.query(
      `INSERT INTO mailbox (id, tenant_id, user_id, kind, provider, address, status, password_ciphertext, imap_host, imap_port, imap_security, username)
       VALUES ($1, app_current_tenant(), $2, 'common', 'imap', 'rfq@lb.test', 'connected', $3, 'localhost', $4, 'tls', $5)`, [mailboxId, owner, passwordFor(mailboxId, imap.password), imap.port, imap.username]);
    await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [mailboxId]);
  });
});
afterAll(async () => {
  await imap.stop();
  await q((tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSGH','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

const ENQ = 'Please quote 2 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, ready 20 December 2026. FOB.';

describe('a look-back of 3 days', () => {
  it('reads mail inside the window by every normal rule, skips mail older than it, and sends nothing', async () => {
    imap.add(mime({ id: 'old@abc', from: 'ahmed@abc-trading.test', fromName: 'Ahmed Saleh', to: 'rfq@lb.test', subject: 'Four days old', body: ENQ }), { at: days(4) });
    imap.add(mime({ id: 'enq1@abc', from: 'ahmed@abc-trading.test', fromName: 'Ahmed Saleh', to: 'rfq@lb.test', subject: 'Rates please', body: ENQ }), { at: days(2.5) });
    imap.add(mime({ id: 'reply1@abc', from: 'ahmed@abc-trading.test', fromName: 'Ahmed Saleh', to: 'rfq@lb.test', subject: 'Re: Rates please', body: 'Any news?', extra: ['In-Reply-To: <enq1@abc>', 'References: <enq1@abc>'] }), { at: days(2) });
    imap.add(mime({ id: 'enq2@abc', from: 'ahmed@abc-trading.test', fromName: 'Ahmed Saleh', to: 'rfq@lb.test', subject: 'Same again', body: ENQ }), { at: days(1) });

    // before "Start reading" a mailbox reads nothing
    expect(await pollAll(appDb(), { reader: null, poll: POLL() })).toBe(0);
    await q((tx) => startReading(tx, { userId: owner, role: 'admin' }, mailboxId, days(3)));
    expect(await pollAll(appDb(), { reader: null, poll: POLL() })).toBe(3);   // the 4-day-old mail is outside the window

    await q(async (tx) => {
      const led = (await tx.query(`SELECT subject, outcome, reason FROM inbound_ledger ORDER BY received_at`)).rows;
      expect(led.map((r) => [r.subject, r.outcome])).toEqual([['Rates please', 'rfq'], ['Re: Rates please', 'handled'], ['Same again', 'rfq']]);
      expect(led[1].reason).toContain('belongs to RFQ-');                       // link-first held on old mail: the reply made no second RFQ
      const rfqs = (await tx.query(`SELECT reference, possible_duplicate_of, held_reason FROM rfq ORDER BY created_at`)).rows;
      expect(rfqs).toHaveLength(2);
      expect(rfqs[0].possible_duplicate_of).toBeNull();
      expect(rfqs[1].possible_duplicate_of).not.toBeNull();                      // the duplicate guard held on old mail: flagged, partners held
      expect(rfqs[1].held_reason).toContain('Possible duplicate of RFQ-');
      // nothing is ever sent: only drafts exist
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE status <> 'draft'`)).rows[0].n).toBe(0);
      expect((await tx.query(`SELECT count(*)::int AS n FROM inbound_ledger WHERE outcome = 'received'`)).rows[0].n).toBe(0);
    });
    expect(await pollAll(appDb(), { reader: null, poll: POLL() })).toBe(0);      // read once
  });
});
