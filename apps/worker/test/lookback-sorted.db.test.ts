import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { startReading } from '@spot/mail';
import { appDb, closeDbs, makeCompany, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { FakeImap, makeCert } from '../../../packages/mail/test/fake-imap.ts';
import { mime, passwordFor } from '../../../packages/mail/test/sync-kit.ts';
import { pollAll } from '../src/intake.ts';

/**
 * DECISION 14 under the F2 sorter: "Start reading" with a look-back of 1, 3 or 7 days reads EXACTLY the mail inside the window and none outside it, and what it reads is sorted by the same rules as new mail:
 * an RFQ the rules settle becomes an RFQ, a sign the rules cannot settle becomes a Possible RFQ (codes only, nothing read), ordinary mail leaves nothing. Mail older than the window is not even handed to the intake.
 * The window is the mail's own date: `since` = now minus the days chosen (apps/api mailbox.controller.ts `reading`); the list of marks keeps a mail 14 days FROM WHEN SPOT TOOK IT IN, so old mail read now starts
 * its 14 days now, not on the day it was sent (the screen says: "A Possible RFQ keeps its mark for 14 days from when MARSA took the mail in, so older mail that is read now starts its 14 days now, not on the day it was sent.").
 */
let cert: Awaited<ReturnType<typeof makeCert>>;
const days = (n: number) => new Date(Date.now() - n * 86_400_000);
const POLL = () => ({ imap: { ca: cert.cert, env: { ...process.env, MAIL_EXTRA_CA: cert.cert } as NodeJS.ProcessEnv } });
const ENQ = 'Please quote 2 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, ready 20 December 2026. FOB.';
const fakes: FakeImap[] = [];

beforeAll(async () => {
  for (const [code, c, name, fn] of [['CNSGH', 'CN', 'Shanghai', '12345---'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------']]) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
  cert = await makeCert();
});
const tenants: string[] = [];
afterAll(async () => {
  for (const f of fakes) await f.stop();
  for (const t of tenants) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSGH','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

describe.each([1, 3, 7])('a look-back of %i day(s), mail sorted by the F2 rules', (n) => {
  it(`reads exactly the mail inside ${n} day(s): the settled RFQ becomes an RFQ, the unsettled sign a Possible RFQ, ordinary mail nothing; mail older than the window is never handed to the intake`, async () => {
    const imap = await new FakeImap(cert).start(); fakes.push(imap);
    const tenant = await makeCompany(`Lookback ${n} Co`); tenants.push(tenant);
    const mailboxId = randomUUID();
    const q = <T>(f: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), tenant, f);
    const owner = await q(async (tx) => {
      const u = await makeUser(tx, 'admin');
      await tx.query(`UPDATE company_setting SET common_mailbox_address = 'rfq@lb.test'`);
      await tx.query(`INSERT INTO mailbox (id, tenant_id, user_id, kind, provider, address, status, password_ciphertext, imap_host, imap_port, imap_security, username) VALUES ($1, app_current_tenant(), $2, 'common', 'imap', 'rfq@lb.test', 'connected', $3, 'localhost', $4, 'tls', $5)`, [mailboxId, u, passwordFor(mailboxId, imap.password), imap.port, imap.username]);
      await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [mailboxId]);
      return u;
    });
    const from = { from: 'ahmed@abc-trading.test', fromName: 'Ahmed Saleh', to: 'rfq@lb.test' };
    const inside = n - 0.5, outside = n + 0.5;   // half a day inside, half a day outside the window
    imap.add(mime({ id: `out-rfq@${n}`, ...from, subject: 'Rates please', body: ENQ }), { at: days(outside) });
    imap.add(mime({ id: `out-possible@${n}`, ...from, from: 'x@elsewhere.test', subject: 'Shanghai to Hamad', body: 'Thanks for the call.' }), { at: days(outside + 1) });
    imap.add(mime({ id: `in-rfq@${n}`, ...from, subject: 'Rates please', body: ENQ }), { at: days(inside) });
    imap.add(mime({ id: `in-possible@${n}`, ...from, from: 'y@elsewhere.test', subject: 'Shanghai to Hamad', body: 'Thanks for the call.' }), { at: days(inside - 0.1) });
    imap.add(mime({ id: `in-ordinary@${n}`, ...from, from: 'z@elsewhere.test', subject: 'Lunch?', body: 'Are we on for Thursday?' }), { at: days(inside - 0.2) });

    expect(await pollAll(appDb(), { reader: null, poll: POLL() })).toBe(0);   // before "Start reading" nothing is read
    const since = new Date(Date.now() - n * 86_400_000);                        // what the API passes for lookbackDays = n
    await q((tx) => startReading(tx, { userId: owner, role: 'admin' }, mailboxId, since));
    expect(await pollAll(appDb(), { reader: null, poll: POLL() })).toBe(3);   // exactly the three mails inside the window were handed over
    await q(async (tx) => {
      const led = (await tx.query(`SELECT outcome, provider_ref FROM inbound_ledger ORDER BY received_at`)).rows;
      expect(led.map((r) => r.outcome).sort()).toEqual(['person', 'rfq']);   // the ordinary mail left nothing
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq`)).rows[0].n).toBe(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM triage_item WHERE state = 'open'`)).rows[0].n).toBe(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE status <> 'draft'`)).rows[0].n).toBe(0);   // nothing was sent
    });
    expect(await pollAll(appDb(), { reader: null, poll: POLL() })).toBe(0);   // read once
  });
});
