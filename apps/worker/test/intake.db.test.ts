// End to end, without a real mailbox: a fake IMAP server holds mail; the worker's pass reads it and the intake turns each mail into an RFQ,
// a card for a person, a link on an RFQ, or noise. Every mail ends in the ledger with a reason.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { FakeImap, makeCert } from '../../../packages/mail/test/fake-imap.ts';
import { mime, passwordFor } from '../../../packages/mail/test/sync-kit.ts';
import { alertUnclaimedAll, pollAll, sweepAll } from '../src/intake.ts';

let imap: FakeImap, tenant: string, mailboxId: string, owner: string;
const mins = (n: number) => new Date(Date.now() - n * 60_000);
const POLL = () => ({ imap: { ca: cert.cert, env: { ...process.env, MAIL_EXTRA_CA: cert.cert } as NodeJS.ProcessEnv } });
let cert: Awaited<ReturnType<typeof makeCert>>;

beforeAll(async () => {
  for (const [code, c, name, fn] of [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------']]) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
  cert = await makeCert(); imap = await new FakeImap(cert).start();
  tenant = await makeCompany('Worker Co');
  mailboxId = randomUUID();
  await withTenant(appDb(), tenant, async (tx) => {
    owner = await makeUser(tx, 'owner');
    await tx.query(`UPDATE app_user SET email = 'olivia@wk.test' WHERE id = $1`, [owner]);
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), 'wk.test')`);
    await tx.query(`UPDATE company_setting SET common_mailbox_address = 'rfq@wk.test'`);
    await tx.query(
      `INSERT INTO mailbox (id, tenant_id, user_id, kind, provider, address, status, password_ciphertext, imap_host, imap_port, imap_security, username, sync_state, window_start)
       VALUES ($1, app_current_tenant(), $2, 'common', 'imap', 'rfq@wk.test', 'connected', $3, 'localhost', $4, 'tls', $5, 'active', $6)`, [mailboxId, owner, passwordFor(mailboxId, imap.password), imap.port, imap.username, mins(300)]);
    await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [mailboxId]);
  });
});
afterAll(async () => {
  await imap.stop();
  await withTenant(appDb(), tenant, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSGH','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

const q = <T>(f: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), tenant, f);

describe('the worker pass: a mailbox in, RFQs and cards out', () => {
  it('reads each mail once; an RFQ\'s mail ends as an RFQ or a link, a mail with a sign that was not read is a Possible RFQ, ordinary mail leaves no row at all; no text, sender or subject is kept anywhere', async () => {
    imap.add(mime({ id: 'enq1@abc', from: 'ahmed@abc-trading.test', fromName: 'ABC Trading', to: 'rfq@wk.test', subject: 'Rates please', body: 'Please quote 2 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, ready 20 December 2026. FOB. SECRET-BODY-4471' }), { at: mins(100) });
    imap.add(mime({ id: 'news@x', from: 'no-reply@vendor.test', to: 'rfq@wk.test', subject: 'Our newsletter', body: 'Unsubscribe here' }), { at: mins(90) });
    imap.add(mime({ id: 'boss@wk', from: 'olivia@wk.test', fromName: 'Olivia Owner', to: 'rfq@wk.test', subject: 'Quote for ABC', body: 'Please quote Gulf Bridge, 1 x 20GP Shanghai to Hamad, contact Mona mona@gulfbridge.test' }), { at: mins(80) });
    imap.add(mime({ id: 'reply@abc', from: 'ahmed@abc-trading.test', fromName: 'ABC Trading', to: 'rfq@wk.test', subject: 'Re: Rates please', body: 'Any news?', extra: ['In-Reply-To: <enq1@abc>', 'References: <enq1@abc>'] }), { at: mins(70) });
    imap.add(mime({ id: 'hello@abc', from: 'someone@else.test', fromName: 'Someone', to: 'rfq@wk.test', subject: 'Hello', body: 'Just saying hello. SECRET-BODY-4471' }), { at: mins(60) });
    const n = await pollAll(appDb(), { reader: null, poll: POLL() });
    expect(n).toBe(5);
    await q(async (tx) => {
      const rows = (await tx.query(`SELECT subject, from_addr, outcome, reason FROM inbound_ledger ORDER BY received_at`)).rows;
      // the newsletter and "Hello" are ordinary mail: no row. The other three are kept, without a sender or a subject.
      expect(rows.map((r) => [r.subject, r.from_addr, r.outcome])).toEqual([[null, null, 'rfq'], [null, null, 'person'], [null, null, 'handled']]);
      for (const r of rows) expect(r.reason).toBeTruthy();
      // the sender of "Quote for ABC" is inside the company, and IMAP stamps no sender check: so it is NOT read, it is a Possible RFQ
      expect((await tx.query(`SELECT kind, subject FROM triage_item`)).rows).toEqual([{ kind: 'inside_unverified', subject: null }]);
      const rfqs = (await tx.query(`SELECT reference, customer_email, source, assignee_id FROM rfq`)).rows;
      expect(rfqs).toHaveLength(1); expect(rfqs[0]).toMatchObject({ customer_email: 'ahmed@abc-trading.test', source: 'common_mailbox', assignee_id: null });
      for (const table of ['inbound_ledger', 'triage_item', 'timeline_event', 'audit_entry', 'alert', 'rfq_mail_link', 'llm_usage']) {
        expect((await tx.query(`SELECT count(*)::int AS n FROM ${table} t WHERE t::text LIKE '%SECRET-BODY-4471%'`)).rows[0].n, table).toBe(0);
      }
    });
  });

  it('a second pass hands over nothing already read', async () => {
    expect(await pollAll(appDb(), { reader: null, poll: POLL() })).toBe(0);
  });

  it('a mailbox that is not switched on (preview) or is paused reads nothing', async () => {
    await q((tx) => tx.query(`UPDATE mailbox SET sync_state = 'preview' WHERE id = $1`, [mailboxId]));
    imap.add(mime({ id: 'late@abc', from: 'ahmed@abc-trading.test', to: 'rfq@wk.test', subject: 'Another request', body: 'Please quote 1 x 40HC from Shanghai to Hamad.' }), { at: mins(5) });
    expect(await pollAll(appDb(), { reader: null, poll: POLL() })).toBe(0);
    await q((tx) => tx.query(`UPDATE mailbox SET sync_state = 'active', paused = true WHERE id = $1`, [mailboxId]));
    expect(await pollAll(appDb(), { reader: null, poll: POLL() })).toBe(0);
    await q((tx) => tx.query(`UPDATE mailbox SET paused = false WHERE id = $1`, [mailboxId]));
    expect(await pollAll(appDb(), { reader: null, poll: POLL() })).toBe(1);
  });

  it('the unclaimed alert and the stale-ledger sweep run from the worker, once and without losing a mail', async () => {
    // the unclaimed RFQs were made "now": nothing has waited four working hours yet
    expect(await alertUnclaimedAll(appDb(), new Date())).toBe(0);
    const later = new Date(Date.now() + 14 * 24 * 3600_000);
    expect(await alertUnclaimedAll(appDb(), later)).toBeGreaterThan(0);
    expect(await alertUnclaimedAll(appDb(), later)).toBe(0);   // once
    // a mail taken in whose processing never finished becomes a card
    await q((tx) => tx.query(`INSERT INTO inbound_ledger (tenant_id, mailbox_id, message_key, from_addr, subject, created_at) VALUES (app_current_tenant(), $1, repeat('a', 64), 'x@y.test', 'Stuck', now() - interval '1 hour')`, [mailboxId]));
    expect(await sweepAll(appDb(), 10)).toBe(1);
    await q(async (tx) => {
      expect((await tx.query(`SELECT outcome FROM inbound_ledger WHERE subject = 'Stuck'`)).rows[0].outcome).toBe('person');
      expect((await tx.query(`SELECT count(*)::int AS n FROM inbound_ledger WHERE outcome = 'received'`)).rows[0].n).toBe(0);
    });
  });
});
