import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerCompany } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { MODULES, type ModuleName } from '@marsa/kernel';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { handleInboundMail, type MailText } from '../src/index.ts';

/** Jobs belong to Sales and Operations and Documentation, not to Core (Inbox): an enquiry opens a job only for a company that has one of them. */
loadEnv();
let db: Db;
const NOW = new Date('2026-11-12T08:00:00Z');
const ENQ = 'Please quote LCL from Busan to Hamad port. Cargo: ball bearings. 3,200 kg, 7.5 cbm. Ready 26 Nov 2026. FOB.';
let mailbox = { address: 'sales@noor.test', userId: '' };
const enquiry = (): MailText => ({ messageId: `<${randomUUID()}@customer.test>`, from: 'sara@argus.example', fromName: 'Sara Khan', to: [mailbox.address], cc: [], subject: 'Rate request Busan-Hamad', body: ENQ, date: NOW, inReplyTo: [], references: [], attachments: [] } as unknown as MailText);
const noise = (): MailText => ({ ...enquiry(), subject: 'Lunch on Friday?', body: 'Are we still on for lunch on Friday? Thanks.' });

async function company(modules: readonly ModuleName[]) {
  const email = `${randomUUID()}@m.test`;
  const s = await registerCompany(db, { companyName: `Mods ${randomUUID().slice(0, 6)}`, country: 'QA', ownerName: 'N', email, password: 'a-long-password-1' });
  const t = s.tenantId;
  mailbox = { address: email, userId: s.userId };
  await withTenant(db, t, (tx) => tx.query(`UPDATE tenant_entitlement SET enabled = (module = ANY($1))`, [modules as string[]]));
  return t;
}
const jobs = (t: string) => withTenant(db, t, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM job`)).rows[0].n));
const items = (t: string) => withTenant(db, t, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM inbound_triage WHERE status = 'open'`)).rows[0].n));

beforeAll(async () => { await migrate(); await seedReferenceTables(); db = createPool(); });
afterAll(async () => db.end());

describe('who may open a job from a mail', () => {
  it('Inbox alone: the enquiry becomes an item for a person, never a job', async () => {
    const t = await company([]);
    const out = await handleInboundMail(db, t, enquiry(), { reader: null, now: NOW, mailbox });
    expect(out.kind).toBe('triage');
    expect(await jobs(t)).toBe(0);
    expect(await items(t)).toBe(1);
  });

  it('Inbox alone: a person cannot turn that item into a job either', async () => {
    const t = await company([]);
    const out = await handleInboundMail(db, t, enquiry(), { reader: null, now: NOW, mailbox });
    const { resolveTriage } = await import('../src/index.ts');
    const owner = { label: 'user:x', userId: randomUUID(), role: 'owner', functions: ['sales'] } as never;
    await expect(withTenant(db, t, (tx) => resolveTriage(tx, owner, (out as { triageId: string }).triageId, 'make_job', NOW))).rejects.toThrow(/Sales or Operations and Documentation/);
    expect(await jobs(t)).toBe(0);
  });

  it('Inbox alone: mail that is not about a shipment is left alone and nothing is stored', async () => {
    const t = await company([]);
    const out = await handleInboundMail(db, t, noise(), { reader: null, now: NOW, mailbox });
    expect(out.kind).toBe('ignored');
    expect(await items(t)).toBe(0);
    expect(await jobs(t)).toBe(0);
  });

  for (const owner of ['sales', 'ops_docs'] as const) {
    it(`${owner} (and nothing else): the enquiry opens a job`, async () => {
      const t = await company(MODULES.filter((m) => m === owner));
      const out = await handleInboundMail(db, t, enquiry(), { reader: null, now: NOW, mailbox });
      expect(out, JSON.stringify(out)).toMatchObject({ kind: 'enquiry' });
      expect(await jobs(t)).toBe(1);
    });
  }

  it('Transport / Accounts alone: no job from a mailed enquiry either', async () => {
    const t = await company(['transport', 'accounts']);
    expect((await handleInboundMail(db, t, enquiry(), { reader: null, now: NOW, mailbox })).kind).toBe('triage');
    expect(await jobs(t)).toBe(0);
  });

  it('Customs alone: a mailed request opens its job in Customs, never in Sales', async () => {
    const t = await company(['customs']);
    const out = await handleInboundMail(db, t, enquiry(), { reader: null, now: NOW, mailbox });
    expect(out).toMatchObject({ kind: 'enquiry', note: 'customs request' });
    expect(await jobs(t)).toBe(1);
    expect((await withTenant(db, t, (tx) => tx.query(`SELECT current_department FROM job`))).rows[0].current_department).toBe('customs');
  });
});
