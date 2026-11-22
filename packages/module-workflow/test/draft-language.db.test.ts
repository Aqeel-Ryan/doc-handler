import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerCompany } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { nameKey } from '../src/bookings/clients.ts';
import { chaseTick, composeDraft, customerLanguage, DraftLanguageMissing, getPref, redraftInLanguage, reminderMessageAr, statusMessageAr, type Actor } from '../src/index.ts';

/** The language of what MARSA writes (D-64): customer drafts follow the customer's setting (English by default), can be rewritten per draft, and a missing template stops the draft. */
loadEnv();
let db: Db, T: string, owner: string, actor: Actor;
const T0 = new Date('2026-11-02T08:00:00Z');
const at = (h: number) => new Date(T0.getTime() + h * 3_600_000);
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);

async function customer(name: string, language: 'en' | 'ar' | 'both' | null) {
  if (language) await tx((t) => t.query(`INSERT INTO client (tenant_id, name, name_key, created_by, language) VALUES (app_current_tenant(), $1, $2, 'test', $3)`, [name, nameKey(name), language]));
  const job = await tx(async (t) => (await t.query(
    `INSERT INTO job (tenant_id, reference, current_department, stage, created_by, status, assignee_user_id, customer_name, customer_email) VALUES (app_current_tenant(), $1, 'sales', 'quoting', 'test', 'open', $2, $3, $4) RETURNING id`,
    [`JOB-${randomUUID().slice(0, 8)}`, owner, name, `buyer@${nameKey(name).replace(/\W/g, '') || 'x'}.example`])).rows[0].id as string);
  const msg = await tx(async (t) => (await t.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, status, to_addrs, subject, body, created_by, sent_at) VALUES (app_current_tenant(), $1, 'customer_quote', 'sent', ARRAY['buyer@x.example'], 'Quotation for MRS-1', 'Please find our quotation.', 'test', $2) RETURNING id`, [job, T0])).rows[0].id as string);
  return { job, msg };
}
const chase = (msg: string) => tx(async (t) => (await t.query(`SELECT id, status, subject, body, language, spec FROM job_message WHERE chase_of = $1 ORDER BY chase_step LIMIT 1`, [msg])).rows[0]);

beforeAll(async () => {
  await migrate(); await seedReferenceTables(); db = createPool();
  const reg = await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' });
  T = reg.tenantId; owner = reg.userId;
  actor = { label: `user:${owner}`, userId: owner, role: 'owner', functions: ['sales'] } as Actor;
});
afterAll(async () => db.end());

describe('composing a draft in a language', () => {
  const en = () => ({ subject: 'S', body: 'English body' }), ar = () => ({ subject: 'م', body: 'نص عربي' });
  it('English, Arabic, or both (English then Arabic)', () => {
    expect(composeDraft('x', 'en', { en, ar })).toEqual({ subject: 'S', body: 'English body' });
    expect(composeDraft('x', 'ar', { en, ar })).toEqual({ subject: 'م', body: 'نص عربي' });
    const both = composeDraft('x', 'both', { en, ar });
    expect(both.subject).toBe('S / م');
    expect(both.body.indexOf('English body')).toBeLessThan(both.body.indexOf('نص عربي'));
  });
  it('a missing template stops the draft, names the language and the kind, and never falls back', () => {
    expect(() => composeDraft('invoice', 'ar', { en })).toThrow(DraftLanguageMissing);
    expect(() => composeDraft('invoice', 'ar', { en })).toThrow(/The Arabic template for “invoice” does not exist, so the draft was not made \(language asked for: Arabic\)/);
    expect(() => composeDraft('invoice', 'both', { en })).toThrow(/The Arabic template/);
    expect(() => composeDraft('invoice', 'en', { ar })).toThrow(/The English template/);
  });
});

describe('a reminder to a customer', () => {
  it('is English for a customer with no setting, and for one set to English', async () => {
    const a = await customer('Plain Co', null), b = await customer('English Co', 'en');
    await tx((t) => chaseTick(t, at(49)));
    for (const x of [a, b]) { const c = await chase(x.msg); expect(c.body).toMatch(/we have not had an answer yet/); expect(c.language).toBe('en'); }
    expect(await tx((t) => customerLanguage(t, { customer_name: 'Plain Co', customer_email: null }))).toBe('en');
  });
  it('is Arabic for a customer set to Arabic, found by name, and records the language and how to write it again', async () => {
    const x = await customer('Al Noor Trading', 'ar');
    await tx((t) => chaseTick(t, at(49)));
    const c = await chase(x.msg);
    expect(c.language).toBe('ar');
    expect(c.body).toContain('ولم نتلقَّ رداً بعد');
    expect(c.body).toContain('عرض سعرنا');
    expect(c.body).not.toContain('we have not had an answer');
    expect(c.subject).toBe('رد: Quotation for MRS-1');
    expect(c.spec).toMatchObject({ kind: 'chase', step: 1 });
  });
  it('is both languages, English first, for a customer set to both', async () => {
    const x = await customer('Both Co', 'both');
    await tx((t) => chaseTick(t, at(49)));
    const c = await chase(x.msg);
    expect(c.language).toBe('both');
    expect(c.body.indexOf('we have not had an answer yet')).toBeGreaterThan(-1);
    expect(c.body.indexOf('we have not had an answer yet')).toBeLessThan(c.body.indexOf('ولم نتلقَّ رداً بعد'));
  });
  it('a person can write one draft again in another language before it is approved, and back; a sent one cannot be changed; a wrong choice is refused', async () => {
    const x = await customer('Switch Co', 'en');
    await tx((t) => chaseTick(t, at(49)));
    const c = await chase(x.msg);
    const asAr = await tx((t) => redraftInLanguage(t, actor, x.job, c.id, 'ar'));
    expect(asAr.language).toBe('ar'); expect(asAr.body).toContain('ولم نتلقَّ رداً بعد');
    expect((await chase(x.msg)).language).toBe('ar');
    const back = await tx((t) => redraftInLanguage(t, actor, x.job, c.id, 'en'));
    expect(back.body).toMatch(/we have not had an answer yet/);
    await expect(tx((t) => redraftInLanguage(t, actor, x.job, c.id, 'fr'))).rejects.toThrow('Choose English, Arabic or both.');
    await tx((t) => t.query(`UPDATE job_message SET status = 'sent', sent_at = now() WHERE id = $1`, [c.id]));
    await expect(tx((t) => redraftInLanguage(t, actor, x.job, c.id, 'ar'))).rejects.toThrow('Only a draft can be edited.');
  });
  it('a draft written by hand (no recipe) cannot be rewritten, and says so', async () => {
    const x = await customer('Hand Co', 'en');
    const id = await tx(async (t) => (await t.query(`INSERT INTO job_message (tenant_id, job_id, kind, status, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'customer_quote', 'draft', '{}', 's', 'b', 'test') RETURNING id`, [x.job])).rows[0].id as string);
    await expect(tx((t) => redraftInLanguage(t, actor, x.job, id, 'ar'))).rejects.toThrow(/cannot be written again in another language/);
  });
});

describe('the Arabic texts read as written', () => {
  const job = { reference: 'MRS-1', customer_name: 'Argus', stage: 'in_transit', origin_country: 'KR', origin_port: 'Busan', destination_country: 'QA', destination_port: 'Hamad', current_department: 'operations' } as never;
  it('the status update says where the shipment stands in Arabic', () => {
    const m = statusMessageAr(job, 'Noor Freight', null, T0);
    expect(m.subject).toBe('[MRS-1] تحديث بشأن شحنتكم');
    expect(m.body).toContain('الوضع الآن: بضاعتكم في الطريق.');
  });
  it('the payment reminder gives the invoice, the amount and the days', () => {
    const m = reminderMessageAr(job, { invoice_no: 'INV-9', currency: 'QAR', due_date: '2026-10-20' } as never, 1500, 12, 'Noor Freight', 'IBAN QA00', 2);
    expect(m.subject).toBe('[MRS-1] تذكير: الفاتورة INV-9 متأخرة السداد');
    expect(m.body).toContain('متأخرة 12 يوماً');
    expect(m.body).toContain('طريقة الدفع:');
    expect(m.body).toContain('IBAN QA00');
  });
});

describe('internal alerts, digests and notices follow the person\'s own language', () => {
  it('the language of notices is the user\'s language, English until they switch', async () => {
    expect((await tx((t) => getPref(t, owner))).lang).toBe('en');
    await tx((t) => t.query(`UPDATE app_user SET language = 'ar' WHERE id = $1`, [owner]));
    expect((await tx((t) => getPref(t, owner))).lang).toBe('ar');
  });
});
