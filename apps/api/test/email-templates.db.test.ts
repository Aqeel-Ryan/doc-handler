import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { composeFromTemplates, EMAIL_KINDS, listMessage } from '@marsa/module-workflow';
import { FakeGoogle } from '../../../packages/mail/test/fake-google.ts';
import { seedTenant } from '../../../tools/scripts/seed.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Email templates, through the real routes: the three layers (a person's own over the company's over the system default, a LOCKED company template over a person's), what a template may contain,
 * a required field left empty blocking the send, the sending rules unchanged (the sender's own mailbox, the approval click, the recipients), who can read what, a company without the module, and the history.
 */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, fake: FakeGoogle;
let O: Client, M: Client, A: Client, B: Client, S: Client, ownerId: string, aId: string, aEmail: string, bEmail: string;
const body = { customer_name: 'Argus Trading', customer_email: 'sara@argus.example', direction: 'import', mode: 'FCL', origin_country: 'KR', destination_country: 'QA', commodity: 'Auto parts', container_count: 1, container_type: '40HC', origin_port: 'KRPUS', destination_port: 'Hamad' };
const url = (k: string, l: string, s?: string) => `/settings/email-templates/${k}/${l}${s ? `/${s}` : ''}`;
const put = (c: Client, k: string, l: string, scope: string, b: object) => c.req('PUT', url(k, l, scope), b);
const TPL = { subject: '[{{job_number}}] Papers for {{customer_name}}', body: 'Hello {{customer_name}}, for {{job_reference_line}} please send:\n{{requested_documents}}\n— {{sender_name}}, {{company_name}}' };

async function connectMailbox(c: Client, email: string) {
  fake.address = email;
  const read = new URL((await c.post('/mail/google/connect', { purpose: 'read' })).body.url);
  await c.post('/mail/google/callback', { code: 'good-code', state: read.searchParams.get('state') });
  const snd = new URL((await c.post('/mail/google/connect', { purpose: 'send' })).body.url);
  fake.grantedScope = 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send';
  expect((await c.post('/mail/google/callback', { code: 'good-code', state: snd.searchParams.get('state') })).status).toBe(200);
}

beforeAll(async () => {
  process.env.REGISTER_LIMIT_PER_HOUR = '1000';
  db = await setupDb(); T = await newTenant(db, 'EmailTpl');
  fake = await new FakeGoogle().start();
  Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  api = await startApi(testDeps(db));
  const o = await newUser(db, T, 'owner'); ownerId = o.id;
  O = await new Client(api.base).signIn(o.email);
  M = await new Client(api.base).signIn((await newUser(db, T, 'manager')).email);
  const a = await newUser(db, T, 'staff', { department: 'operations', email: `a.${run}@tpl.test` }); aId = a.id; aEmail = a.email;
  const b = await newUser(db, T, 'staff', { department: 'operations', email: `b.${run}@tpl.test` }); bEmail = b.email;
  A = await new Client(api.base).signIn(a.email); B = await new Client(api.base).signIn(b.email);
  S = await new Client(api.base).signIn((await newUser(db, T, 'staff', { department: 'sales' })).email);
}, 120_000);
afterAll(async () => { await api.close(); await fake.stop(); await db.end(); });

describe('what a template may contain', () => {
  it('an unknown or misspelled field is refused with the fields that exist; braces that do not close are refused', async () => {
    const r = await put(A, 'document_request', 'en', 'user', { subject: 'Hi {{jobnumber}}', body: 'Dear {{custmer_name}} {{eval}}' });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/“\{\{custmer_name\}\}” is not a field of this email \(did you mean \{\{customer_name\}\}\?\)/);
    expect(JSON.stringify(r.body)).toMatch(/The fields are: \{\{customer_name\}\}/);
    expect((await put(A, 'document_request', 'en', 'user', { subject: 'x', body: 'Hello {{customer_name' })).status).toBe(400);
    expect((await A.get(url('document_request', 'en'))).body.yours).toBeNull(); // nothing was saved
  });
  it('a default CC must be a registered person of the company', async () => {
    expect((await put(A, 'document_request', 'en', 'user', { ...TPL, default_cc: ['stranger@elsewhere.test'] })).status).toBe(400);
    expect((await put(A, 'document_request', 'en', 'user', { ...TPL, default_cc: ['nope'] })).status).toBe(400);
  });
});

describe('the layers', () => {
  it('with nothing saved the system default applies, and the editor shows its fields, in both languages', async () => {
    const d = (await A.get(url('document_request', 'en'))).body;
    expect(d).toMatchObject({ applies: 'default', company: null, yours: null, default: EMAIL_KINDS.document_request!.defaults.en });
    expect(d.fields.map((f: { name: string }) => f.name)).toContain('requested_documents');
    expect((await A.get(url('document_request', 'ar'))).body.default.body).toMatch(/^السيد\/السيدة/);
  });
  it('the company’s template over the default (an Owner or Manager only); a person’s own over the company’s', async () => {
    expect((await put(A, 'document_request', 'en', 'company', { ...TPL })).status).toBe(403);
    expect((await put(M, 'document_request', 'en', 'company', { subject: 'Company: [{{job_number}}]', body: 'Company wording for {{customer_name}}:\n{{requested_documents}}' })).status).toBe(200);
    expect((await B.get(url('document_request', 'en'))).body).toMatchObject({ applies: 'company', company: { subject: 'Company: [{{job_number}}]', locked: false } });
    expect((await put(A, 'document_request', 'en', 'user', TPL)).status).toBe(200);
    expect((await A.get(url('document_request', 'en'))).body.applies).toBe('user');
    expect((await B.get(url('document_request', 'en'))).body.applies).toBe('company'); // B has none of their own
  });
  it('a LOCKED company template cannot be overridden: the person’s own is set aside and cannot be saved', async () => {
    expect((await A.post(url('document_request', 'en', 'lock'), { locked: true })).status).toBe(403);
    expect((await M.post(url('document_request', 'en', 'lock'), { locked: true })).body).toMatchObject({ locked: true });
    expect((await A.get(url('document_request', 'en'))).body.applies).toBe('company'); // theirs is kept but does not apply
    const r = await put(B, 'document_request', 'en', 'user', TPL);
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toMatch(/locked this template/);
    // the list says so per language
    const l = (await A.get('/settings/email-templates')).body.find((k: { kind: string }) => k.kind === 'document_request');
    expect(l.languages.en).toMatchObject({ applies: 'company', locked: true, yours: true });
    expect(l.languages.ar).toMatchObject({ applies: 'default', locked: false });
  });
  it('unlocked again, the person’s own applies again; reset puts back the layer below (theirs: the company’s; the company’s: the default)', async () => {
    await M.post(url('document_request', 'en', 'lock'), { locked: false });
    expect((await A.get(url('document_request', 'en'))).body.applies).toBe('user');
    expect((await A.req('DELETE', url('document_request', 'en', 'user'))).status).toBe(200);
    expect((await A.get(url('document_request', 'en'))).body).toMatchObject({ applies: 'company', yours: null });
    expect((await A.req('DELETE', url('document_request', 'en', 'company'))).status).toBe(403);
    expect((await M.req('DELETE', url('document_request', 'en', 'company'))).status).toBe(200);
    expect((await A.get(url('document_request', 'en'))).body).toMatchObject({ applies: 'default', company: null });
  });
  it('every change is in the version history (who, what, when) and in the audit log; a reset keeps the history', async () => {
    const h = (await M.get(`${url('document_request', 'en', 'history')}?scope=company`)).body as Array<{ version: number; action: string; changed_by: string; subject: string | null }>;
    expect(h.map((x) => x.action)).toEqual(['reset', 'unlock', 'lock', 'save']);
    expect(h.every((x) => x.changed_by.startsWith('user:'))).toBe(true);
    expect(h.find((x) => x.action === 'save')!.subject).toBe('Company: [{{job_number}}]');
    expect((await A.get(`${url('document_request', 'en', 'history')}?scope=company`)).status).toBe(403);
    const acts = await withTenant(db, T, async (t) => (await t.query(`SELECT action FROM audit_entry WHERE action LIKE 'email_template.%' ORDER BY id`)).rows.map((r) => r.action));
    expect(acts).toEqual(expect.arrayContaining(['email_template.saved', 'email_template.locked', 'email_template.unlocked', 'email_template.reset']));
  });
});

describe('who can read what', () => {
  it('a person’s own template and history are theirs alone; another person, even an Owner, sees none of it', async () => {
    await put(A, 'document_followup', 'en', 'user', { subject: 'Mine [{{job_number}}]', body: 'Secret wording for {{customer_name}}\n{{requested_documents}}' });
    expect((await B.get(url('document_followup', 'en'))).body.yours).toBeNull();
    expect((await O.get(url('document_followup', 'en'))).body.yours).toBeNull();
    expect(JSON.stringify((await B.get('/settings/email-templates')).body)).not.toMatch(/Secret wording/);
    expect((await B.get(`${url('document_followup', 'en', 'history')}?scope=user`)).body).toEqual([]);
    expect(((await A.get(`${url('document_followup', 'en', 'history')}?scope=user`)).body as unknown[]).length).toBe(1);
    expect(await withTenant(db, T, async (t) => Number((await t.query(`SELECT count(*) AS n FROM email_template WHERE user_id = $1`, [aId])).rows[0].n))).toBe(1);
  });
  it('another company sees none of this company’s templates, and cannot write into it', async () => {
    const T2 = await newTenant(db, 'EmailTplOther');
    const X = await new Client(api.base).signIn((await newUser(db, T2, 'owner')).email);
    await put(M, 'document_followup', 'en', 'company', { subject: 'Ours [{{job_number}}]', body: 'Our company wording {{customer_name}} {{requested_documents}}' });
    expect((await X.get(url('document_followup', 'en'))).body).toMatchObject({ company: null, yours: null, applies: 'default' });
    expect(await withTenant(db, T2, async (t) => Number((await t.query(`SELECT count(*) AS n FROM email_template`)).rows[0].n))).toBe(0);
    await put(X, 'document_followup', 'en', 'company', { subject: 'Theirs [{{job_number}}]', body: 'Their wording {{customer_name}} {{requested_documents}}' });
    expect((await M.get(url('document_followup', 'en'))).body.company.subject).toBe('Ours [{{job_number}}]');
  });
});

describe('a company without the module', () => {
  it('Operations off: its email types are not listed and their routes answer 403; a Core type (the handover) is still there', async () => {
    const T3 = randomUUID();
    await seedTenant(db, T3, `Sales only ${run}`, { modules: ['sales'] });
    const SO = await new Client(api.base).signIn((await newUser(db, T3, 'owner')).email);
    const kinds = ((await SO.get('/settings/email-templates')).body as Array<{ kind: string }>).map((k) => k.kind);
    expect(kinds).toEqual(['handover_intro']);
    for (const [m, u, b] of [['GET', url('document_request', 'en'), undefined], ['PUT', url('document_request', 'en', 'user'), TPL], ['POST', url('document_request', 'en', 'preview'), { subject: 'x', body: 'y' }], ['GET', `${url('document_request', 'en', 'history')}?scope=user`, undefined]] as const) {
      const r = await SO.req(m, u, b);
      expect(r.status, `${m} ${u}`).toBe(403);
      expect(r.body).toMatchObject({ reason: 'module_not_licensed', module: 'ops_docs' });
    }
    expect((await SO.get(url('handover_intro', 'en'))).status).toBe(200);
  });
});

describe('drafting and sending with a template', () => {
  let jobId: string;
  it('the person’s own template writes the draft: their words, the job’s data, their signature, their default CC; and it is still only a draft', async () => {
    await put(O, 'document_request', 'en', 'company', { subject: 'Company [{{job_number}}]', body: 'Company wording {{customer_name}} {{requested_documents}}' });
    await M.req('DELETE', url('document_request', 'en', 'company'));
    await A.req('PUT', '/settings/email-signature', { signature: 'Aisha — Documentation\nDirect 4455 0000' });
    expect((await put(A, 'document_request', 'en', 'user', { ...TPL, default_cc: [bEmail] })).status).toBe(200);
    expect((await O.req('PUT', url('document_request', 'en', 'user'), TPL)).status).toBe(200);
    await O.req('DELETE', url('document_request', 'en', 'user'));
    jobId = (await A.post('/jobs/from-documents', body)).body.id as string;
    await O.post('/settings/followups/templates', { name: 'import', mode: 'FCL', direction: 'import', doc_types: ['commercial_invoice', 'packing_list'] });
    await A.get(`/jobs/${jobId}/checklist`);
    const asked = await A.post(`/jobs/${jobId}/checklist/request`);
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    const d = ((await A.get(`/jobs/${jobId}/file`)).body.messages as Array<{ id: string; status: string; subject: string; body: string; cc_addrs: string[]; to_addrs: string[]; spec: { template: Array<{ source: string; version: number }> } }>).find((m) => m.id === asked.body.message_id)!;
    expect(d.status).toBe('draft');
    expect(d.subject).toMatch(/^\[JOB-\d{4}-\d+\] Papers for Argus Trading$/);
    expect(d.body).toMatch(/^Hello Argus Trading, for JOB-\d{4}-\d+ please send:\n {2}- Commercial invoice\n {2}- Packing list\n— .+, Demo|— .+, /);
    expect(d.body).toMatch(/\n\nAisha — Documentation\nDirect 4455 0000$/);
    expect(d.cc_addrs).toEqual([bEmail]);              // pre-filled, shown on the draft, editable before it is sent
    expect(d.to_addrs).toEqual(['sara@argus.example']); // the recipient is still the job's customer, not the template's
    const rec = (await withTenant(db, T, async (t) => (await t.query(`SELECT spec FROM job_message WHERE id = $1`, [d.id])).rows[0])).spec as { template: unknown[] };
    expect(rec.template).toEqual([expect.objectContaining({ source: 'user', lang: 'en', version: expect.any(Number), templateId: expect.any(String) })]); // which template and version wrote the draft
    expect(fake.sent).toHaveLength(0);
  });
  it('sent from the sender’s own mailbox through the Send route, with the words they wrote', async () => {
    await connectMailbox(A, aEmail);
    const d = ((await A.get(`/jobs/${jobId}/file`)).body.messages as Array<{ id: string; content_hash: string; kind: string }>).find((m) => m.kind === 'document_request')!;
    const before = fake.sent.length;
    const r = await A.post(`/job-messages/${d.id}/send`, { content_hash: d.content_hash });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'sent', delivered_to: ['sara@argus.example'] });
    const raw = fake.sent[before]!.raw;
    expect(raw).toMatch(new RegExp(`^From: .*${aEmail.replace('.', '\\.')}`, 'mi'));   // never a colleague's mailbox
    expect(raw).toMatch(/^To: sara@argus\.example$/m);
    expect(raw).toMatch(/Papers for Argus Trading|UGFwZXJz/);
    expect(await withTenant(db, T, async (t) => (await t.query(`SELECT status, approved_by FROM job_message WHERE id = $1`, [d.id])).rows[0])).toMatchObject({ status: 'sent', approved_by: `user:${aId}` });
  });
  it('the Template dropdown writes a draft again from the layer chosen, and changes nothing else', async () => {
    const j2 = (await A.post('/jobs/from-documents', body)).body.id as string;
    await A.get(`/jobs/${j2}/checklist`);
    const m = (await A.post(`/jobs/${j2}/checklist/request`)).body.message_id as string;
    const before = (await withTenant(db, T, async (t) => (await t.query(`SELECT to_addrs, status FROM job_message WHERE id = $1`, [m])).rows[0]));
    const r = await A.post(`/job-messages/${m}/template`, { layer: 'default' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.body).toMatch(/^Dear Argus Trading,\n\nTo go ahead with /);
    expect((await A.post(`/job-messages/${m}/template`, { layer: 'company' })).status).toBe(404); // no company template now
    expect((await A.post(`/job-messages/${m}/template`, { layer: 'user' })).body.body).toMatch(/^Hello Argus Trading/);
    expect(await withTenant(db, T, async (t) => (await t.query(`SELECT to_addrs, status FROM job_message WHERE id = $1`, [m])).rows[0])).toEqual(before);
    expect((await S.post(`/job-messages/${m}/template`, { layer: 'default' })).status).toBeGreaterThanOrEqual(400); // a person of another department cannot touch it
  });
  it('a required field with no value blocks the send, names the field, sends nothing, and is cleared when the person fills the text in', async () => {
    await put(A, 'handover_intro', 'en', 'user', { subject: 'Hand {{job_number}}', body: 'Dear {{customer_name}}, {{handover_line}} ({{job_number}}) {{company_name}}' });
    const composed = await withTenant(db, T, (tx) => composeFromTemplates(tx, { kind: 'handover_intro', lang: 'en', userId: aId, vars: () => ({ customer_name: 'Argus', job_number: '', company_name: 'Co', handover_line: 'x' }), fallback: {} }));
    expect(composed.empty).toEqual(['job_number']);
    // a draft that was made with that field empty (the drafting code records it on the draft)
    const j3 = (await A.post('/jobs/from-documents', body)).body.id as string;
    await A.get(`/jobs/${j3}/checklist`);
    const m = (await A.post(`/jobs/${j3}/checklist/request`)).body.message_id as string;
    await withTenant(db, T, (t) => t.query(`UPDATE job_message SET spec = spec || '{"blocked_fields": ["job_number"]}'::jsonb WHERE id = $1`, [m]));
    const view = async () => ((await A.get(`/jobs/${j3}/file`)).body.messages as Array<{ id: string; content_hash: string }>).find((x) => x.id === m)!;
    const before = fake.sent.length;
    const blocked = await A.post(`/job-messages/${m}/send`, { content_hash: (await view()).content_hash });
    expect(blocked.status).toBe(400);
    expect(JSON.stringify(blocked.body)).toMatch(/cannot be sent yet: a field its template needs is empty \(“Job number”\)/);
    expect(fake.sent.length).toBe(before);
    expect((await A.patch(`/job-messages/${m}`, { body: 'Dear Argus, here is what we need for the job. Thank you.' })).status).toBe(200);
    expect((await A.post(`/job-messages/${m}/send`, { content_hash: (await view()).content_hash })).status).toBe(200);
    expect(fake.sent.length).toBe(before + 1);
  });
  it('rendering in Arabic and in English, with the job’s data and without it', async () => {
    const withJob = await A.post(url('document_request', 'ar', 'preview'), { subject: EMAIL_KINDS.document_request!.defaults.ar.subject, body: EMAIL_KINDS.document_request!.defaults.ar.body, job_id: jobId });
    expect(withJob.body).toMatchObject({ sample: false, empty: [] });
    expect(withJob.body.body).toMatch(/^السيد\/السيدة Argus Trading،/);
    expect(withJob.body.subject).toMatch(/^\[JOB-/);
    const sample = await A.post(url('document_request', 'ar', 'preview'), { subject: 'x {{job_number}}', body: EMAIL_KINDS.document_request!.defaults.ar.body });
    expect(sample.body).toMatchObject({ sample: true, subject: 'x J-26-00777' });
    expect(sample.body.body).toMatch(/^السيد\/السيدة شركة أرغوس للتجارة،/);
    const en = await A.post(url('document_request', 'en', 'preview'), { subject: '{{job_number}}', body: 'Customer: {{customer_name}} / {{eta}} / {{port_of_discharge}}', job_id: jobId });
    expect(en.body.body).toBe('Customer: Argus Trading /  / Hamad');   // a field MARSA does not hold for this job is empty, never invented
    expect((await A.post(url('document_request', 'en', 'preview'), { subject: 'x', body: 'y', job_id: randomUUID() })).status).toBeGreaterThanOrEqual(400);
  });
});

describe('the default is the wording the code uses', () => {
  it('a draft written with no template is word for word what it was before templates existed', async () => {
    await withTenant(db, T, async (tx) => {
      const items = [{ doc_type: 'commercial_invoice', problem: false }];
      const refs = { reference: 'J-1', booking: null, bl: null, customer: 'Argus', company: 'Co' };
      const fb = listMessage('request', items, refs, 'S');
      const got = await composeFromTemplates(tx, { kind: 'document_request', lang: 'en', userId: ownerId, fallback: fb, vars: () => ({}), threadSubject: null });
      expect(got.used).toEqual([{ lang: 'en', source: 'code', templateId: null, version: null }]);
      expect({ subject: got.subject, body: got.body }).toEqual(fb.en());
      const threaded = await composeFromTemplates(tx, { kind: 'document_request', lang: 'en', userId: ownerId, fallback: fb, vars: () => ({}), threadSubject: 'Your enquiry' });
      expect(threaded.subject).toBe('Re: Your enquiry');   // a thread keeps its subject
    });
  });
});
