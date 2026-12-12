// ROUND 7.5, SAMPLE MODE. A feature test, not a corpus: it checks the buttons and the guards of the sample company, with the product's own made-up data (no test mail is written here).
//   - only the operator makes a sample company (the flag is a table the application can only read; no company route writes it);
//   - the seeding makes RFQs at six steps by the product's own services;
//   - a sample company can never obtain a real mailbox, a real send, a WhatsApp send or a model call: tests at the ports, with fakes that FAIL the test if called;
//   - the Send step on a sample RFQ completes on screen and sends nothing; the person's mailbox connect is refused.
import 'reflect-metadata';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite, operatorAddSampleCompany, operatorCompanies, upsertOperator, type OperatorDb } from '@spot/access';
import { withTenant } from '@spot/db';
import { FakeSystemMailer, isSampleTenant } from '@spot/kernel';
import { dbDictionarySource, ShieldRefused } from '@spot/llm';
import { SamplePort, SAMPLE_MAILS } from '@spot/mail/inbox';
import { seedSampleCompany, SAMPLE_STEPS } from '@spot/quoting/sample';
import { MemoryObjectStore } from '@spot/storage';
import { SAMPLE_MAIL_LINKS, SAMPLE_POSSIBLE_RFQ } from '@spot/access';
import { appDb, closeDbs, operatorDb as makeOperatorDb, ownerDb } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { fakeOutbox, openDoor } from '../src/modules/send/doors.ts';
import { call, PW, q, server, signIn, type Who } from './access-walk.kit.ts';

let http: Server, op: OperatorDb;
const sentByWhatsApp: unknown[] = [];
const waFake = { send: async () => { sentByWhatsApp.push(1); throw new Error('a sample company must never reach the WhatsApp sender'); } };
const mailer = new FakeSystemMailer();
const store = new MemoryObjectStore();
const render = async () => new TextEncoder().encode('%PDF-1.4 sample');
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
let T = '', prospect: Who, adminEmail = '', operatorId = '';
const newEmail = (p: string) => `${p}.${randomUUID().slice(0, 8)}@prospect.example`;

beforeAll(async () => {
  op = makeOperatorDb();
  operatorId = (await upsertOperator(op, `op.${randomUUID().slice(0, 8)}@marsa.test`, 'a long operator password')).id;
  const deps = { db: appDb(), now: () => new Date(), systemMailer: mailer, files: { store, scanner: { scan: async () => ({ clean: true }) } }, whatsapp: { transport: waFake } };
  const app = await createApp(deps as never);
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer();
  server.base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  adminEmail = newEmail('prospect');
  const r = await operatorAddSampleCompany(op, appDb(), operatorId, { name: 'Sample Prospect Co', country: 'QA', adminEmail, accessStart: day(-1), accessEnd: day(60) }, (db, t) => seedSampleCompany(db, t, { store, render }), new Date(), { mailer, origin: 'http://web.test' });
  T = r.companyId;
  expect(r.emailSent).toBe(true);
  const link = mailer.linkTo(adminEmail)!;
  await acceptInvite(appDb(), link.split('/').pop()!, 'Prospect Person', PW);
  prospect = await signIn(adminEmail);
}, 240_000);
afterAll(async () => { http?.close(); await closeDbs(); });

describe('only the operator makes a sample company', () => {
  it('the flag is set, the operator list shows the flag and counts only, and the Admin link was emailed (never returned)', async () => {
    expect(await isSampleTenant(appDb(), T)).toBe(true);
    const row = (await operatorCompanies(op)).find((c) => c.companyId === T)!;
    expect(row.isSample).toBe(true);
    expect(row.mailboxesConnected).toBe(0);   // the sample mailbox is not a connected mailbox
    expect(Object.keys(row).sort()).toEqual(['accessEnd', 'accessStart', 'adminEmail', 'closesOn', 'companyId', 'country', 'isSample', 'lastActivity', 'mailboxesConnected', 'name', 'rfqs', 'spend30d', 'spendTotal', 'state', 'suspended', 'users']);
  });
  it('the application role can read but never write the flag (a company Admin or any route cannot flip it)', async () => {
    await expect(withTenant(appDb(), T, (tx) => tx.query(`DELETE FROM company_sample`))).rejects.toThrow(/permission denied/);
    await expect(withTenant(appDb(), T, (tx) => tx.query(`INSERT INTO company_sample (tenant_id) VALUES (app_current_tenant())`))).rejects.toThrow();
    await expect(withTenant(appDb(), T, (tx) => tx.query(`UPDATE company_sample SET created_at = now()`))).rejects.toThrow(/permission denied/);
  });
  it('no company source file writes company_sample or is_sample (structural)', () => {
    const root = path.resolve(import.meta.dirname, '../../..');
    const hits: string[] = [];
    (function walk(d: string) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (['node_modules', '.next', 'dist', 'migrations', 'test', '.git'].includes(e.name)) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(e.name) && /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(company_sample|operator_company)\b|SET\s+is_sample\b/i.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(root, p));
      }
    })(path.join(root, 'apps'));
    (function walk(d: string) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (['node_modules', 'dist', 'migrations', 'test'].includes(e.name)) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.ts$/.test(e.name) && /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(company_sample|operator_company)\b|SET\s+is_sample\b/i.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(root, p));
      }
    })(path.join(root, 'packages'));
    expect(hits).toEqual([]);   // the only writers are the SQL functions of migrations 0076 and 0079
  });
  it('the seeding refuses a company that is not a sample company', async () => {
    const other = (await q<{ id: string }>(T, `SELECT id FROM company`))[0]!.id;
    expect(other).toBe(T);
    const { createCompany } = await import('@spot/access');
    const c = await createCompany(appDb(), { name: 'Real Co', country: 'QA', adminEmail: newEmail('real') }, 'system:test');
    await expect(seedSampleCompany(appDb(), c.tenantId, { store, render })).rejects.toThrow(/only made for a sample company/);
  });
});

describe('the seeding makes the expected sample shapes', () => {
  it('six RFQs at six steps, every name and address made up, nothing real, and the one person has no sign-in', async () => {
    const rows = await q<{ reference: string; status: string; stage: string; customer_ref: string; name: string; email: string | null }>(T, `SELECT r.reference, r.status, r.stage, r.customer_ref, c.name, r.customer_email AS email FROM rfq r JOIN customer c ON c.id = r.customer_id ORDER BY r.customer_ref`);
    expect(rows.map((r) => r.customer_ref)).toEqual(['SAMPLE-1', 'SAMPLE-2', 'SAMPLE-3', 'SAMPLE-4', 'SAMPLE-5', 'SAMPLE-6']);
    expect(rows.every((r) => r.name.endsWith('(sample)') && r.email!.endsWith('.example'))).toBe(true);
    expect(rows.map((r) => `${r.status}/${r.stage}`)).toEqual(['open/new', 'open/sourcing', 'open/compare', 'open/quote', 'open/awaiting', 'won/closed']);
    expect(SAMPLE_STEPS).toHaveLength(6);
    const partners = await q<{ name: string; emails: string[] }>(T, `SELECT name, emails FROM freight_partner`);
    expect(partners.length).toBe(3);
    expect(partners.every((p) => p.name.endsWith('(sample)') && p.emails.every((e) => e.endsWith('.example')))).toBe(true);
    expect((await q(T, `SELECT 1 FROM partner_quote`)).length).toBeGreaterThanOrEqual(9);   // made-up partner prices (three RFQs of three)
    expect((await q(T, `SELECT 1 FROM quote_option`)).length).toBeGreaterThan(0);          // the comparison was built by the product's own code
    expect((await q(T, `SELECT 1 FROM rfq_message WHERE kind = 'partner_request' AND status = 'sent' AND provider_message_id = 'sample:not-sent'`)).length).toBe(2);
    expect((await q(T, `SELECT 1 FROM rfq_message WHERE kind = 'quotation' AND status = 'draft'`)).length).toBe(1);
    const coord = await q<{ id: string }>(T, `SELECT id FROM app_user WHERE handle = 'sample'`);
    expect(coord.length).toBe(1);
    expect((await ownerDb().query(`SELECT 1 FROM auth_credential WHERE user_id = $1`, [coord[0]!.id])).rowCount).toBe(0);   // nobody can sign in as them
  });
  it('the prospect signed up as an Owner who is also a coordinator and got one sample mailbox, the mail links and a Possible RFQ', async () => {
    const me = await call('GET', '/me', prospect);
    expect(me.json.user).toMatchObject({ role: 'owner', alsoCoordinator: true });
    expect(me.json.sample).toBe(true);
    const box = await q<{ id: string; provider: string; send_allowed: boolean; mail_tier: string }>(T, `SELECT id, provider, send_allowed, mail_tier FROM mailbox`);
    expect(box).toHaveLength(1);
    expect(box[0]).toMatchObject({ provider: 'sample', send_allowed: true, mail_tier: 'read' });
    const refs = await q<{ provider_id: string }>(T, `SELECT provider_id FROM rfq_mail_ref`);
    const ids = new Set(SAMPLE_MAILS.map((m) => m.id));
    expect(refs.length).toBe(SAMPLE_MAIL_LINKS.reduce((n, l) => n + l.mails.length, 0));
    expect(refs.every((r) => ids.has(r.provider_id))).toBe(true);   // every link names a mail the sample mailbox really holds
    expect(ids.has(SAMPLE_POSSIBLE_RFQ.id)).toBe(true);
    expect((await q(T, `SELECT 1 FROM triage_item WHERE state = 'open'`)).length).toBe(1);
    expect(SAMPLE_MAILS.every((m) => m.from.address.endsWith('.example') && m.to.every((t) => t.address.endsWith('.example')))).toBe(true);
  });
  it('the inbox serves the made-up mail through the sample port (nothing is contacted)', async () => {
    const box = (await q<{ id: string }>(T, `SELECT id FROM mailbox`))[0]!.id;
    const folders = await call('GET', `/inbox/${box}/folders`, prospect);
    expect(folders.status).toBe(200);
    const msgs = await call('GET', `/inbox/${box}/messages`, prospect);
    expect(msgs.status).toBe(200);
    expect((msgs.json.items ?? msgs.json).length).toBeGreaterThan(0);
    expect((await new SamplePort().folders()).length).toBe(2);
  });
});

describe('nothing leaves a sample company: tests at the ports', () => {
  it('the database refuses a real mailbox for a sample company, a sample mailbox for another company, and a WhatsApp connection for a sample company', async () => {
    const uid = (await q<{ id: string }>(T, `SELECT id FROM app_user LIMIT 1`))[0]!.id;
    await expect(withTenant(appDb(), T, (tx) => tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2)`, [uid, newEmail('real')]))).rejects.toThrow(/sample company cannot connect a real mailbox/);
    for (const p of ['google', 'microsoft']) await expect(withTenant(appDb(), T, (tx) => tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', $3, $2)`, [uid, newEmail('real'), p]))).rejects.toThrow(/real mailbox/);
    const { createCompany } = await import('@spot/access');
    const c = await createCompany(appDb(), { name: 'Plain Co', country: 'QA', adminEmail: newEmail('plain') }, 'system:test');
    const admin = (await acceptInvite(appDb(), c.inviteToken, 'Plain Admin', PW)).userId;
    await expect(withTenant(appDb(), c.tenantId, (tx) => tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'sample', $2)`, [admin, newEmail('x')]))).rejects.toThrow(/Only a sample company/);
    await expect(withTenant(appDb(), T, (tx) => tx.query(`INSERT INTO whatsapp_connection (tenant_id, purpose) VALUES (app_current_tenant(), 'customer')`))).rejects.toThrow(/Nothing leaves a sample company|null value|violates/);
  });
  it('the send door of a sample mailbox is the sample door: no provider door, no fake outbox', async () => {
    fakeOutbox.mails.length = 0;
    expect(openDoor(appDb(), T, { id: 'x', provider: 'sample' })).toEqual({ kind: 'sample' });
    expect(fakeOutbox.mails).toHaveLength(0);
  });
  it('the model gateway refuses a sample company (its dictionary source says so) and still serves a real one', async () => {
    const src = dbDictionarySource(appDb());
    await expect(src.load(T)).rejects.toMatchObject({ reason: 'sample_company' });
    await expect(src.load(T)).rejects.toBeInstanceOf(ShieldRefused);
    const { createCompany } = await import('@spot/access');
    const c = await createCompany(appDb(), { name: 'Real Reader Co', country: 'QA', adminEmail: newEmail('rr') }, 'system:test');
    await expect(src.load(c.tenantId)).resolves.toBeTruthy();
  });
  it('connecting a mailbox, a WhatsApp line, or inviting someone is refused with a plain sentence', async () => {
    const imap = await call('POST', '/mailboxes/imap', prospect, { address: newEmail('own'), kind: 'personal' });
    expect(imap.status).toBe(403);
    expect(imap.json.error.code).toBe('sample_company');
    expect(imap.json.error.message).toMatch(/no real mailbox can be connected/);
    for (const p of ['google', 'microsoft']) expect((await call('GET', `/mailboxes/${p}/start`, prospect)).json.error?.code).toBe('sample_company');
    expect((await call('PUT', '/settings/whatsapp/line', prospect, {})).json.error?.code).toBe('sample_company');
    expect((await call('POST', '/team/invites', prospect, { email: newEmail('x'), role: 'coordinator' })).json.error?.code).toBe('sample_company');
  });
});

describe('the Send step on a sample RFQ completes on screen and sends nothing', () => {
  it('the checks run on the real draft, the message ends as sent with the sample mark, and nothing reached any outbox or WhatsApp sender', async () => {
    const [m] = await q<{ id: string; rfq_id: string }>(T, `SELECT m.id, m.rfq_id FROM rfq_message m WHERE m.kind = 'quotation' AND m.status = 'draft'`);
    expect(m).toBeTruthy();
    const draft = await call('GET', `/rfqs/${m!.rfq_id}/messages/${m!.id}`, prospect);
    expect(draft.status).toBe(200);
    // a stale hash is still refused: the check before Send is not weakened on sample data
    const stale = await call('POST', `/rfqs/${m!.rfq_id}/messages/${m!.id}/send`, prospect, { content_hash: '0'.repeat(64) });
    expect(stale.status).toBe(409);
    fakeOutbox.mails.length = 0;
    const sent = await call('POST', `/rfqs/${m!.rfq_id}/messages/${m!.id}/send`, prospect, { content_hash: draft.json.hash });
    expect(sent.status).toBe(200);
    expect(sent.json).toMatchObject({ status: 'sent', sample: true, note: 'Sample: not sent' });
    const row = (await q<{ status: string; provider_message_id: string }>(T, `SELECT status, provider_message_id FROM rfq_message WHERE id = $1`, [m!.id]))[0]!;
    expect(row).toMatchObject({ status: 'sent', provider_message_id: 'sample:not-sent' });
    expect(fakeOutbox.mails).toHaveLength(0);
    expect(sentByWhatsApp).toHaveLength(0);
    const again = await call('GET', `/rfqs/${m!.rfq_id}/messages/${m!.id}`, prospect);
    expect(again.json.sample).toBe(true);   // the screen shows "Sample: not sent"
  });
});
