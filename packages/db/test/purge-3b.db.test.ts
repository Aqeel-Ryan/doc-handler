import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, withTenant, type Db } from '../src/index.ts';
import { migrate } from '../src/migrate.ts';
import { appDb, closeDbs } from '../../../tools/dev/testkit.ts';

/**
 * THE PURGE (decision 13), proved on a seeded copy: a database migrated up to 0037 holds old rows with senders and subjects; migration 0038 (the owner role, company by company because the
 * owner is filtered by row-level security too) sets them to NULL, keeps every row, id, count and outcome, makes rfq_mail_ref rows for the RFQ-linked mail, and the app role still cannot delete.
 */
const MIGRATIONS = resolve(import.meta.dirname, '../migrations');
const withDb = (url: string, name: string) => { const u = new URL(url); u.pathname = `/${name}`; return u.toString(); };
let name = '', admin: Db, owner: Db, appUrl = '', ownerUrl = '';
const tenants: string[] = [];
interface Seed { tenant: string; mailbox: string; rfq: string; ledgerNoise: string; ledgerHandled: string; ledgerLinked: string; ledgerPartner: string; ledgerRfq: string; ledgerPerson: string; cardOpen: string; cardMade: string; cardNotForUs: string }
const seeds: Seed[] = [];
const dirs: string[] = [];

beforeAll(async () => {
  const base = process.env.DATABASE_OWNER_URL!;
  const adminUrl = process.env.TEST_ADMIN_URL ?? `postgres://postgres:postgres@127.0.0.1:${process.env.PG_PORT ?? 5442}/postgres`;
  const small = (url: string) => { const was = process.env.PG_POOL_MAX; process.env.PG_POOL_MAX = '1'; const p = createPool(url); if (was === undefined) delete process.env.PG_POOL_MAX; else process.env.PG_POOL_MAX = was; return p; };
  name = `spot_run${Date.now().toString(36)}p_test`;
  admin = small(adminUrl);
  await admin.query(`CREATE DATABASE "${name}" OWNER spot_owner`);
  const own = small(withDb(adminUrl, name));
  try { await own.query('ALTER SCHEMA public OWNER TO spot_owner'); } finally { await own.end(); }
  ownerUrl = withDb(base, name);
  appUrl = withDb(process.env.DATABASE_URL!, name);
  // 1. the schema as it was before this step: every migration up to 0037
  const old = mkdtempSync(join(tmpdir(), 'spot-mig-')); dirs.push(old);
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '0038')) copyFileSync(join(MIGRATIONS, f), join(old, f));
  await migrate(ownerUrl, old);
  owner = createPool(ownerUrl);
  // 2. old rows, as the old intake wrote them: sender and subject on every row
  for (let i = 0; i < 2; i++) seeds.push(await seed(i));
  // 3. this step's migrations
  const mine = mkdtempSync(join(tmpdir(), 'spot-mig-')); dirs.push(mine);
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x < '0040')) copyFileSync(join(MIGRATIONS, f), join(mine, f));   // 0038 and 0039 are this step's; later ones belong to other work
  const applied = await migrate(ownerUrl, mine);
  expect(applied).toEqual(['0038_inbox_3b_refs_and_purge.sql', '0039_rfq_user_view.sql']);
}, 60_000);

afterAll(async () => {
  await owner?.end().catch(() => undefined);
  await admin?.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch(() => undefined);
  await admin?.end().catch(() => undefined);
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  await closeDbs();
});

async function seed(i: number): Promise<Seed> {
  const tenant = randomUUID(); tenants.push(tenant);
  return withTenant(owner, tenant, async (tx) => {
    await tx.query(`INSERT INTO company (id, name) VALUES ($1, $2)`, [tenant, `Purge Co ${i}`]);
    await tx.query(`INSERT INTO company_setting (tenant_id) VALUES ($1)`, [tenant]);
    const user = (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role) VALUES (app_current_tenant(), $1, 'Sara', 'coordinator') RETURNING id`, [`sara${i}@purge.test`])).rows[0].id;
    const mailbox = (await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2) RETURNING id`, [user, `sara${i}@purge.test`])).rows[0].id;
    const rfq = (await tx.query(`INSERT INTO rfq (tenant_id, reference, source, customer_email) VALUES (app_current_tenant(), $1, 'own_mailbox', 'ahmed@customer.test') RETURNING id`, [`RFQ-2026-000${i + 1}`])).rows[0].id;
    const led = async (outcome: string, reason: string, o: { rfq?: string | null; intent?: string | null; ref?: string | null } = {}) => (await tx.query(
      `INSERT INTO inbound_ledger (tenant_id, mailbox_id, message_key, from_addr, subject, received_at, outcome, reason, intent, rfq_id, provider_ref, finished_at)
       VALUES (app_current_tenant(), $1, $2, 'secret.sender@elsewhere.test', 'SECRET subject of a private mail', now(), $3, $4, $5, $6, $7, now()) RETURNING id`,
      [mailbox, `${randomUUID().replace(/-/g, '')}${randomUUID().replace(/-/g, '')}`.slice(0, 64), outcome, reason, o.intent ?? null, o.rfq ?? null, o.ref ?? null])).rows[0].id as string;
    const card = async (state: string, ledger: string | null, kind = 'other') => (await tx.query(
      `INSERT INTO triage_item (tenant_id, ledger_id, mailbox_id, provider_ref, kind, from_addr, from_name, subject, received_at, reason, state)
       VALUES (app_current_tenant(), $1, $2, $3, $4, 'secret.sender@elsewhere.test', 'Secret Sender', 'SECRET subject of a private mail', now(), 'It needs a person. (copied: SECRET words from the mail)', $5) RETURNING id`, [ledger, mailbox, `ref-${randomUUID()}`, kind, state])).rows[0].id as string;
    const ledgerPerson = await led('person', 'It needs a person. SECRET words from the mail', { ref: 'p-person' });
    return {
      tenant, mailbox, rfq,
      ledgerNoise: await led('noise', 'not an enquiry (SECRET words)', { ref: 'p-noise' }),
      ledgerHandled: await led('handled', 'something SECRET', { ref: 'p-handled', intent: 'linked' }),
      ledgerLinked: await led('handled', 'belongs to RFQ-2026-0001 (the same conversation)', { rfq: rfq, ref: 'p-linked', intent: 'linked' }),
      ledgerPartner: await led('handled', 'a reply from partner Seaway: read', { rfq: rfq, ref: 'p-partner', intent: 'partner_reply' }),
      ledgerRfq: await led('rfq', 'made RFQ-2026-0001 (from the customer)', { rfq: rfq, ref: 'p-rfq', intent: 'new_enquiry' }),
      ledgerPerson,
      cardOpen: await card('open', ledgerPerson, 'unreadable'), cardMade: await card('made_rfq', null), cardNotForUs: await card('not_for_us', null, 'inside_other'),
    };
  });
}

describe('migration 0038: the purge', () => {
  it('after it, no row of inbound_ledger or triage_item holds a sender, a name or a subject (every company)', async () => {
    for (const s of seeds) {
      await withTenant(owner, s.tenant, async (tx) => {
        expect((await tx.query(`SELECT count(*)::int AS n FROM inbound_ledger WHERE from_addr IS NOT NULL OR subject IS NOT NULL`)).rows[0].n).toBe(0);
        expect((await tx.query(`SELECT count(*)::int AS n FROM triage_item WHERE from_addr IS NOT NULL OR from_name IS NOT NULL OR subject IS NOT NULL`)).rows[0].n).toBe(0);
        for (const table of ['inbound_ledger', 'triage_item']) expect((await tx.query(`SELECT count(*)::int AS n FROM ${table} t WHERE t::text ILIKE '%secret%'`)).rows[0].n, `${table}: no copied text`).toBe(0);
      });
    }
  });

  it('nothing is deleted: every row, id, outcome, time and provider ref is still there', async () => {
    for (const s of seeds) {
      await withTenant(owner, s.tenant, async (tx) => {
        const l = (await tx.query(`SELECT id, outcome, provider_ref, rfq_id, intent FROM inbound_ledger ORDER BY provider_ref`)).rows;
        expect(l.map((r) => [r.provider_ref, r.outcome])).toEqual([['p-handled', 'handled'], ['p-linked', 'handled'], ['p-noise', 'noise'], ['p-partner', 'handled'], ['p-person', 'person'], ['p-rfq', 'rfq']]);
        expect(l.find((r) => r.provider_ref === 'p-linked')).toMatchObject({ rfq_id: s.rfq, intent: 'linked' });
        expect((await tx.query(`SELECT id, state FROM triage_item ORDER BY state`)).rows.map((r) => r.state)).toEqual(['made_rfq', 'not_for_us', 'open']);
      });
    }
  });

  it('a row that belongs to no RFQ gets a generic reason; a row that belongs to one keeps its reason', async () => {
    const s = seeds[0]!;
    await withTenant(owner, s.tenant, async (tx) => {
      const reasons = Object.fromEntries((await tx.query(`SELECT provider_ref, reason FROM inbound_ledger`)).rows.map((r) => [r.provider_ref, r.reason]));
      expect(reasons['p-noise']).toBe('ordinary mail (details removed)');
      expect(reasons['p-handled']).toBe('handled (details removed)');
      expect(reasons['p-person']).toBe('a person was asked (details removed)');
      expect(reasons['p-linked']).toMatch(/^belongs to RFQ-2026-0001/);
      expect((await tx.query(`SELECT reason FROM triage_item WHERE id = $1`, [s.cardOpen])).rows[0].reason).toBe('It could not be read as an enquiry, but it may be one.');
      expect((await tx.query(`SELECT reason FROM triage_item WHERE id = $1`, [s.cardNotForUs])).rows[0].reason).toBe('A colleague sent this and it is not a forward or a request we could read.');
    });
  });

  it('the RFQ keeps its customer address (it is on the RFQ, not copied from the ledger); rfq_mail_ref is made for the RFQ-linked mail with the right roles', async () => {
    const s = seeds[0]!;
    await withTenant(owner, s.tenant, async (tx) => {
      expect((await tx.query(`SELECT customer_email FROM rfq WHERE id = $1`, [s.rfq])).rows[0].customer_email).toBe('ahmed@customer.test');
      const refs = (await tx.query(`SELECT provider_id, role, direction FROM rfq_mail_ref ORDER BY provider_id`)).rows;
      expect(refs).toEqual([{ provider_id: 'p-linked', role: 'customer', direction: 'in' }, { provider_id: 'p-partner', role: 'partner', direction: 'in' }, { provider_id: 'p-rfq', role: 'customer', direction: 'in' }]);
    });
  });

  it('REVOKE DELETE still holds: the app role cannot delete from the ledger or the Possible RFQ table (the purge only set columns to NULL)', async () => {
    const app = createPool(appUrl);
    try {
      for (const t of ['inbound_ledger', 'triage_item']) await expect(withTenant(app, seeds[0]!.tenant, (tx) => tx.query(`DELETE FROM ${t}`)), t).rejects.toThrow(/permission denied/);
      await expect(withTenant(app, seeds[0]!.tenant, (tx) => tx.query(`DELETE FROM rfq_mail_ref`))).rejects.toThrow(/permission denied/);
    } finally { await app.end(); }
    // and on the shared test database (the same grants)
    await expect(withTenant(appDb(), randomUUID(), (tx) => tx.query(`DELETE FROM inbound_ledger`))).rejects.toThrow(/permission denied/);
  });

  it('the new tables are tenant-private (RLS forced) and carry no text columns', async () => {
    const rows = (await owner.query(`SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c WHERE c.relname IN ('rfq_mail_ref', 'possible_dismissal', 'rfq_user_view') ORDER BY 1`)).rows;
    expect(rows).toEqual([
      { relname: 'possible_dismissal', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'rfq_mail_ref', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'rfq_user_view', relrowsecurity: true, relforcerowsecurity: true },
    ]);
    const cols = (await owner.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'rfq_mail_ref'`)).rows.map((r) => r.column_name);
    for (const banned of ['subject', 'sender', 'from_addr', 'body', 'text', 'preview']) expect(cols).not.toContain(banned);
  });
});
