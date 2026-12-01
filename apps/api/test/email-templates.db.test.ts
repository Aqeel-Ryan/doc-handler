import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { textOfHtml } from '@marsa/mail';
import { chaseMessage, chaseTick, companyName, composeChaseEmail, composeFromTemplates, composeRfqEmail, composeStatusEmail, composeTruckRequestEmail, draftStatusReply, EMAIL_KINDS, jobRow, listMessage, rfqMessage, statusMessage, truckRequestMessage } from '@marsa/module-workflow';
import { FakeGoogle } from '../../../packages/mail/test/fake-google.ts';
import { seedTenant } from '../../../tools/scripts/seed.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Email templates, through the real routes: the three layers (a person's own over the company's over the system default, a LOCKED company template over a person's), what a template may contain,
 * a required field left empty blocking the send, the sending rules unchanged (the sender's own mailbox, the approval click, the recipients), who can read what, a company without the module, and the history.
 */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, fake: FakeGoogle;
/** A's signature (set in the first test that uses it); a draft the system makes for a job assigned to A carries it from the start. */
const SIG = 'Aisha — Documentation\nDirect 4455 0000';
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
  it('a person’s own template and history are readable by that person and, to READ only, by an Owner or Manager; no one else', async () => {
    await put(A, 'document_followup', 'en', 'user', { subject: 'Mine [{{job_number}}]', body: 'Secret wording for {{customer_name}}\n{{requested_documents}}' });
    // another colleague sees nothing of it, on any route
    expect((await B.get(url('document_followup', 'en'))).body.yours).toBeNull();
    expect(JSON.stringify((await B.get('/settings/email-templates')).body)).not.toMatch(/Secret wording/);
    expect((await B.get(`${url('document_followup', 'en', 'history')}?scope=user`)).body).toEqual([]);   // their own history: empty
    expect((await B.get(url('document_followup', 'en', `of/${aId}`))).status).toBe(403);
    expect((await B.get(`${url('document_followup', 'en', 'history')}?scope=user&user_id=${aId}`)).status).toBe(403);
    expect((await B.get('/settings/email-templates/people')).status).toBe(403);
    // the owner's own view of the template is still their own (none)...
    expect((await O.get(url('document_followup', 'en'))).body.yours).toBeNull();
    // ...but they can read A's, and A's history, and see who has made templates
    for (const reader of [O, M]) {
      const t = await reader.get(url('document_followup', 'en', `of/${aId}`));
      expect(t.status).toBe(200);
      expect(t.body.template).toMatchObject({ subject: 'Mine [{{job_number}}]', body: expect.stringContaining('Secret wording') });
      const h = await reader.get(`${url('document_followup', 'en', 'history')}?scope=user&user_id=${aId}`);
      expect(h.status).toBe(200); expect(h.body).toHaveLength(1);
      expect(h.body[0]).toMatchObject({ action: 'save', subject: 'Mine [{{job_number}}]' });
      const people = (await reader.get('/settings/email-templates/people')).body as Array<{ user_id: string; kind: string; lang: string }>;
      expect(people).toEqual(expect.arrayContaining([expect.objectContaining({ user_id: aId, kind: 'document_followup', lang: 'en' })]));
      expect(JSON.stringify(people)).not.toMatch(/Secret wording/);   // the list says who and which email, never the wording
    }
    expect((await O.get(url('document_followup', 'en', `of/${randomUUID()}`))).status).toBe(404);
    expect((await O.get(url('document_followup', 'en', 'of/not-a-uuid'))).status).toBe(400);
    // reading is not editing: there is no route that changes another person's template, and the owner's own saves and resets touch only the owner's
    expect((await O.req('PUT', url('document_followup', 'en', `user/${aId}`), { subject: 'x', body: 'y' })).status).toBeGreaterThanOrEqual(400);
    await put(O, 'document_followup', 'en', 'user', { subject: 'Owner’s [{{job_number}}]', body: 'Owner wording {{customer_name}} {{requested_documents}}' });
    await O.req('DELETE', url('document_followup', 'en', 'user'));
    expect((await O.get(url('document_followup', 'en', `of/${aId}`))).body.template.subject).toBe('Mine [{{job_number}}]');
    expect(((await A.get(`${url('document_followup', 'en', 'history')}?scope=user`)).body as unknown[]).length).toBe(1);
    expect(await withTenant(db, T, async (t) => Number((await t.query(`SELECT count(*) AS n FROM email_template WHERE user_id = $1`, [aId])).rows[0].n))).toBe(1);
    // reading someone else's is written to the audit log
    expect(await withTenant(db, T, async (t) => Number((await t.query(`SELECT count(*) AS n FROM audit_entry WHERE action = 'email_template.read_other' AND entity_id = $1`, [aId])).rows[0].n))).toBeGreaterThanOrEqual(4);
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
  it('Operations off: its email types are not listed and their routes answer 403; the Core types and Sales’ own are still there', async () => {
    const T3 = randomUUID();
    await seedTenant(db, T3, `Sales only ${run}`, { modules: ['sales'] });
    const SO = await new Client(api.base).signIn((await newUser(db, T3, 'owner')).email);
    const kinds = ((await SO.get('/settings/email-templates')).body as Array<{ kind: string }>).map((k) => k.kind);
    expect(kinds).toEqual(['handover_intro', 'status_update', 'chase', 'partner_request']);   // Core types, and the one Sales sends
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
    const withJob = await A.post(url('document_request', 'ar', 'preview'), { subject: EMAIL_KINDS.document_request!.defaults.ar!.subject, body: EMAIL_KINDS.document_request!.defaults.ar!.body, job_id: jobId });
    expect(withJob.body).toMatchObject({ sample: false, empty: [] });
    expect(withJob.body.body).toMatch(/^السيد\/السيدة Argus Trading،/);
    expect(withJob.body.subject).toMatch(/^\[JOB-/);
    const sample = await A.post(url('document_request', 'ar', 'preview'), { subject: 'x {{job_number}}', body: EMAIL_KINDS.document_request!.defaults.ar!.body });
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

// ───────────────────────── the types added for the pilot ─────────────────────────
const jobOf = (id: string) => withTenant(db, T, async (tx) => jobRow((await tx.query(`SELECT * FROM job WHERE id = $1`, [id])).rows[0]));
const latest = (id: string, kind: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT id, subject, body, cc_addrs, spec, status FROM job_message WHERE job_id = $1 AND kind = $2 AND status = 'draft' ORDER BY created_at DESC LIMIT 1`, [id, kind])).rows[0] as { id: string; subject: string; body: string; cc_addrs: string[]; spec: { template?: Array<{ source: string; signature?: string }>; blocked_fields?: string[] }; status: string });
const cancelDrafts = (id: string, kind: string) => withTenant(db, T, (tx) => tx.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND kind = $2 AND status = 'draft'`, [id, kind]));
const zone = { zone: 'Asia/Qatar', label: 'Qatar' }, deadline = new Date('2026-12-05T11:00:00Z');
/** The text/plain and text/html parts of a sent message, decoded. */
function mimeParts(raw: string): Array<{ type: string; text: string }> {
  const [head, ...rest] = raw.split('\r\n\r\n'); const b = rest.join('\r\n\r\n');
  const ct = /^Content-Type: (.*(?:\r\n[ \t].*)*)/mi.exec(head!)?.[1] ?? '';
  const boundary = /boundary="([^"]+)"/.exec(ct)?.[1];
  if (!boundary) return [{ type: ct.split(';')[0]!.trim(), text: Buffer.from(b.replace(/\s+/g, ''), 'base64').toString('utf8').replace(/\r\n/g, '\n') }];
  return b.split(`--${boundary}`).slice(1, -1).flatMap((p) => mimeParts(p.replace(/^\r\n/, '').replace(/\r\n$/, '')));
}
const view = async (c: Client, id: string, msg: string) => ((await c.get(`/jobs/${id}/file`)).body.messages as Array<{ id: string; content_hash: string; body: string; status: string }>).find((m) => m.id === msg)!;

describe('the types added for the pilot: what is listed', () => {
  it('all nine types are listed for a company with every module; a partner, a haulier and a supplier are written to in English only, so their templates are English only', async () => {
    const kinds = (await A.get('/settings/email-templates')).body as Array<{ kind: string; languages: Record<string, unknown> }>;
    expect(kinds.map((k) => k.kind)).toEqual(Object.keys(EMAIL_KINDS));
    expect(kinds.map((k) => k.kind)).toEqual(expect.arrayContaining(['status_update', 'customs_status', 'chase', 'partner_request', 'truck_request', 'supplier_request']));
    for (const k of ['partner_request', 'truck_request', 'supplier_request']) {
      expect(Object.keys(kinds.find((x) => x.kind === k)!.languages), k).toEqual(['en']);
      expect((await A.get(url(k, 'ar'))).status, k).toBe(403);
      expect((await put(M, k, 'ar', 'company', { subject: 'x', body: 'y' })).status, k).toBe(400);
    }
    for (const k of ['status_update', 'customs_status', 'chase']) expect(Object.keys(kinds.find((x) => x.kind === k)!.languages), k).toEqual(['en', 'ar']);
  });
  it('the editor offers each type’s own fields, and refuses another type’s', async () => {
    expect((await A.get(url('chase', 'en'))).body.fields.map((f: { name: string }) => f.name)).toEqual(expect.arrayContaining(['reply_subject', 'what_we_sent', 'sent_date', 'reminder_request']));
    const r = await put(M, 'chase', 'en', 'company', { subject: '{{reply_subject}}', body: 'Hello {{requested_documents}}' });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/“\{\{requested_documents\}\}” is not a field of this email/);
  });
});

describe('customer status updates and customs status notices', () => {
  let jobId: string;
  it('with no template the draft is word for word what the code wrote before; the company’s template, then the Template dropdown, change only the words', async () => {
    jobId = (await A.post('/jobs/from-documents', body)).body.id as string;
    const make = async () => { await cancelDrafts(jobId, 'status_update'); await withTenant(db, T, async (tx) => expect(await draftStatusReply(tx, await jobOf(jobId).then((j) => j))).toBe(true)); return latest(jobId, 'status_update'); };
    const company = await withTenant(db, T, (tx) => companyName(tx));
    const plain = await make();
    expect(plain.body).toBe(`${statusMessage(await jobOf(jobId), company, null).body}\n\n${SIG}`);   // signed from the start: the job's assignee has a signature
    expect(plain.spec.template).toEqual([expect.objectContaining({ source: 'code' })]);
    // the company's template applies to the draft the system writes (nobody is the sender yet)
    expect((await put(M, 'status_update', 'en', 'company', { subject: '[{{job_number}}] News', body: 'Company news for {{customer_name}}: {{status_line}} ({{route}}) — {{company_name}}' })).status).toBe(200);
    const c = await make();
    expect(c.subject).toMatch(/^\[JOB-[\d-]+\] News$/);
    expect(c.body).toMatch(/^Company news for Argus Trading: .+ \(.+ → .+\) — .+\n\nAisha — Documentation\nDirect 4455 0000$/);
    expect(c.spec.template).toEqual([expect.objectContaining({ source: 'company', lang: 'en' })]);
    // a person's own template, chosen on the draft with the Template dropdown
    expect((await put(A, 'status_update', 'en', 'user', { subject: 'Mine {{job_number}}', body: 'Hi {{customer_name}}, it is {{status_line}} — {{sender_name}}' })).status).toBe(200);
    expect((await A.post(`/job-messages/${c.id}/template`, { layer: 'user' })).body.body).toMatch(/^Hi Argus Trading, it is .+ — .+\n\nAisha — Documentation\nDirect 4455 0000$/);
    expect((await A.post(`/job-messages/${c.id}/template`, { layer: 'default' })).body.body).toBe(plain.body);
    expect((await A.post(`/job-messages/${c.id}/template`, { layer: 'company' })).body.body).toMatch(/^Company news for/);
    // a locked company template cannot be stepped round by choosing another layer for one draft
    await M.post(url('status_update', 'en', 'lock'), { locked: true });
    const refused = await A.post(`/job-messages/${c.id}/template`, { layer: 'user' });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toMatch(/locked the wording of this email/);
    expect((await A.post(`/job-messages/${c.id}/template`, { layer: 'default' })).status).toBe(409);
    expect((await A.post(`/job-messages/${c.id}/template`, { layer: 'company' })).status).toBe(200);
    await M.post(url('status_update', 'en', 'lock'), { locked: false });
    // the recipient and the status of the draft were never touched
    expect(await withTenant(db, T, async (tx) => (await tx.query(`SELECT to_addrs, status FROM job_message WHERE id = $1`, [c.id])).rows[0])).toEqual({ to_addrs: ['sara@argus.example'], status: 'draft' });
  });
  it('a customs milestone uses the customs status template; any other milestone uses the status update template', async () => {
    await put(M, 'customs_status', 'en', 'company', { subject: '[{{job_number}}] Customs', body: 'Customs notice: {{latest_update}}\n\n{{status_line}}\n— {{company_name}}' });
    const job = await jobOf(jobId);
    const at = '2026-12-05T10:00:00.000Z';
    const held = await withTenant(db, T, (tx) => composeStatusEmail(tx, job, { kind: 'status_update', milestone: { label: 'held by customs', at, container: 'MSKU1234565' } }, { lang: 'en', userId: null }));
    expect(held.subject).toMatch(/\] Customs$/);
    expect(held.body).toBe(`Customs notice: Latest: held by customs (container MSKU1234565) on 2026-12-05.\n\nCustoms is holding your cargo for checks and we are following it up.\n— ${await withTenant(db, T, (tx) => companyName(tx))}`);
    const arrived = await withTenant(db, T, (tx) => composeStatusEmail(tx, job, { kind: 'status_update', milestone: { label: 'Arrived', at, container: null } }, { lang: 'en', userId: null }));
    expect(arrived.subject).toMatch(/\] News$/);   // the status update template, not the customs one
    expect(arrived.body).toMatch(/^Company news for Argus Trading: Your cargo has arrived at the port of discharge\./);
    await M.req('DELETE', url('customs_status', 'en', 'company')); await M.req('DELETE', url('status_update', 'en', 'company')); await A.req('DELETE', url('status_update', 'en', 'user'));
  });
  it('a required field with no value is recorded on the draft and blocks the send', async () => {
    await put(M, 'status_update', 'en', 'company', { subject: '[{{job_number}}] News', body: 'News {{job_number}} {{status_line}}' });
    const job = { ...(await jobOf(jobId)), reference: '' };
    const out = await withTenant(db, T, (tx) => composeStatusEmail(tx, job, { kind: 'status_update' }, { lang: 'en', userId: null }));
    expect(out.empty).toEqual(['job_number']);
    await M.req('DELETE', url('status_update', 'en', 'company'));
  });
});

describe('chasers', () => {
  it('the reminder is drafted in the code’s own words with no template, in the company’s with one, and the Template dropdown works on it', async () => {
    const j = (await A.post('/jobs/from-documents', body)).body.id as string;
    const company = await withTenant(db, T, (tx) => companyName(tx));
    const sent = await withTenant(db, T, async (tx) => (await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by, status, sent_at) VALUES (app_current_tenant(), $1, 'customer_quote', ARRAY['sara@argus.example'], '[X] Our quotation', 'q', 'user:test', 'sent', now() - interval '4 days') RETURNING id, sent_at`, [j])).rows[0]);
    const tick = async () => (await withTenant(db, T, (tx) => chaseTick(tx, new Date()))).filter((l) => l.includes('drafted reminder 1'));
    expect(await tick()).toHaveLength(1);
    const plain = await latest(j, 'chase');
    const job = await jobOf(j);
    const orig = { kind: 'customer_quote', subject: '[X] Our quotation', sent_at: new Date(sent.sent_at) };
    expect(plain.body).toBe(`${chaseMessage(orig, { reference: job.reference, customer_name: job.customer_name }, company, 1).body}\n\n${SIG}`);
    expect(plain.subject).toBe('Re: [X] Our quotation');
    await put(M, 'chase', 'en', 'company', { subject: 'Reminder: {{original_subject}}', body: 'Dear {{customer_name}}, still waiting for {{what_we_sent}} (sent {{sent_date}}) about {{job_number}}.\n\n{{reminder_request}}\n{{company_name}}' });
    await cancelDrafts(j, 'chase');
    expect(await tick()).toHaveLength(1);
    const c = await latest(j, 'chase');
    expect(c.subject).toBe('Reminder: [X] Our quotation');
    expect(c.body).toMatch(/^Dear Argus Trading, still waiting for our quotation \(sent \d{4}-\d\d-\d\d\) about JOB-[\d-]+\.\n\nCould you let us know when you can\?/);
    expect(c.spec.template).toEqual([expect.objectContaining({ source: 'company' })]);
    expect((await A.post(`/job-messages/${c.id}/template`, { layer: 'default' })).body.body).toBe(plain.body);
    expect((await A.post(`/job-messages/${c.id}/template`, { layer: 'user' })).status).toBe(404);   // A has no chaser template of their own
    // a required field with no value is recorded
    await put(M, 'chase', 'en', 'company', { subject: '{{reply_subject}}', body: 'About {{job_number}}' });
    expect((await withTenant(db, T, (tx) => composeChaseEmail(tx, { reference: '', customer_name: 'X' }, { of: sent.id, step: 1 }, { lang: 'en', userId: null }))).empty).toEqual(['job_number']);
    await M.req('DELETE', url('chase', 'en', 'company'));
  });
  it('a reminder on a rate request goes to the partner by the partner’s name, in English, and never shows the customer', async () => {
    const j = (await A.post('/jobs/from-documents', body)).body.id as string;
    const job = await jobOf(j);
    const partnerId = await withTenant(db, T, async (tx) => (await tx.query(`INSERT INTO freight_partner (tenant_id, name, emails) VALUES (app_current_tenant(), 'Chaser Freight Partners', ARRAY['rates@chaser-partners.example']) RETURNING id`)).rows[0].id as string);
    await withTenant(db, T, (tx) => tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, partner_id, to_addrs, subject, body, created_by, status, sent_at) VALUES (app_current_tenant(), $1, 'rfq', $2, ARRAY['rates@chaser-partners.example'], '[X] Rate request', 'r', 'user:test', 'sent', now() - interval '4 days')`, [j, partnerId]));
    expect((await withTenant(db, T, (tx) => chaseTick(tx, new Date()))).filter((l) => l.includes(`drafted reminder 1 for ${job.reference}`))).toHaveLength(1);
    const c = await latest(j, 'chase');
    expect(c.body.startsWith('Dear Chaser Freight Partners team,\n')).toBe(true);
    expect(`${c.subject}\n${c.body}`).not.toContain(job.customer_name as string);
    // the Template dropdown writes it again with the same greeting
    const again = (await A.post(`/job-messages/${c.id}/template`, { layer: 'default' })).body.body as string;
    expect(again.startsWith('Dear Chaser Freight Partners team,\n')).toBe(true);
    expect(again).not.toContain(job.customer_name as string);
  });
});

describe('requests to partners and hauliers', () => {
  it('a rate request: the code’s words with no template; the sender’s own template with their signature and default CC; a required field left empty is recorded', async () => {
    const job = await jobOf((await A.post('/jobs/from-documents', body)).body.id as string);
    const company = 'Demo Forwarder W.L.L';
    const none = await withTenant(db, T, (tx) => composeRfqEmail(tx, aId, job, 'Gulf Freight', company, deadline, zone));
    expect({ subject: none.subject, body: none.body }).toEqual(rfqMessage(job, 'Gulf Freight', company, deadline, zone));
    expect(none.used).toEqual([expect.objectContaining({ source: 'code' })]);
    await A.req('PUT', '/settings/email-signature', { signature: 'Aisha — Documentation\nDirect 4455 0000' });
    expect((await put(A, 'partner_request', 'en', 'user', { subject: '[{{job_number}}] Rates please — {{route}}{{load_suffix}}', body: 'Hello {{partner_name}} team,\n\n{{revised_notice}}\n\nShipment:\n{{shipment_details}}\n\nBy {{reply_deadline}}, please.', default_cc: [bEmail] })).status).toBe(200);
    const mine = await withTenant(db, T, (tx) => composeRfqEmail(tx, aId, job, 'Gulf Freight', company, deadline, zone));
    expect(mine.body).toMatch(/^Hello Gulf Freight team,\n\nShipment:\nRoute: .+\nLoad: FCL, 1 × 40HC\nCargo: Auto parts\n\nBy 5 Dec 2026, 14:00 \(Qatar time\), please\.\n\nAisha — Documentation\nDirect 4455 0000$/);
    expect(mine.subject).toMatch(/^\[JOB-[\d-]+\] Rates please — .+, 1 × 40HC$/);
    expect(mine.defaultCc).toEqual([bEmail]);
    expect(mine.used).toEqual([expect.objectContaining({ source: 'user', signature: 'user' })]);
    const revised = await withTenant(db, T, (tx) => composeRfqEmail(tx, aId, job, 'Gulf Freight', company, deadline, zone, true));
    expect(revised.body).toMatch(/^Hello Gulf Freight team,\n\nThe details of this shipment have CHANGED\./);
    const blank = await withTenant(db, T, (tx) => composeRfqEmail(tx, aId, job, '', company, deadline, zone));
    expect(blank.empty).toEqual(['partner_name']);
    await A.req('DELETE', url('partner_request', 'en', 'user'));
  });
  it('a truck request: the code’s words with no template; the company’s with one, the optional delivery line leaving no gap', async () => {
    const job = await jobOf((await A.post('/jobs/from-documents', body)).body.id as string);
    const order = (o: Record<string, unknown> = {}) => ({ pickup_port: 'Hamad Port', delivery_area: 'Industrial Area', delivery_address: 'Warehouse 12', equipment: '40HC', delivery_date: null, ...o }) as never;
    const none = await withTenant(db, T, (tx) => composeTruckRequestEmail(tx, aId, job, order({ delivery_date: '2026-12-07' }), 'Al Noor', 'Co', deadline, zone));
    expect({ subject: none.subject, body: none.body }).toEqual(truckRequestMessage(job, order({ delivery_date: '2026-12-07' }), 'Al Noor', 'Co', deadline, zone));
    await put(M, 'truck_request', 'en', 'company', { subject: '[{{job_number}}] Truck {{pickup_port}} to {{delivery_area}}', body: 'Dear {{haulier_name}},\n\nTake {{cargo_summary}} from {{collect_from}} to {{deliver_to}}.\n\n{{delivery_wanted}}\n\nReply by {{reply_deadline}}.' });
    const without = await withTenant(db, T, (tx) => composeTruckRequestEmail(tx, null, job, order(), 'Al Noor', 'Co', deadline, zone));
    expect(without.body).toBe('Dear Al Noor,\n\nTake Auto parts from Hamad Port to Warehouse 12.\n\nReply by 5 Dec 2026, 14:00 (Qatar time).');
    const withDate = await withTenant(db, T, (tx) => composeTruckRequestEmail(tx, null, job, order({ delivery_date: '2026-12-07' }), 'Al Noor', 'Co', deadline, zone));
    expect(withDate.body).toBe('Dear Al Noor,\n\nTake Auto parts from Hamad Port to Warehouse 12.\n\nDelivery wanted: 7 Dec 2026\n\nReply by 5 Dec 2026, 14:00 (Qatar time).');
    expect((await withTenant(db, T, (tx) => composeTruckRequestEmail(tx, aId, job, order(), '', 'Co', deadline, zone))).empty).toEqual(['haulier_name']);
    await M.req('DELETE', url('truck_request', 'en', 'company'));
  });
});

describe('the sender’s signature is on every email they send, templated or not', () => {
  let jobId: string;
  const draft = async (o: { language?: string; body: string; kind?: string }) => withTenant(db, T, async (tx) => (await tx.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by, language) VALUES (app_current_tenant(), $1, $2, ARRAY['sara@argus.example'], '[X] Notice', $3, 'service:test', $4) RETURNING id`, [jobId, o.kind ?? 'arrival_notice', o.body, o.language ?? 'en'])).rows[0].id as string);
  const assign = (j: string, user: string | null) => withTenant(db, T, (tx) => tx.query(`UPDATE job SET assignee_user_id = $2 WHERE id = $1`, [j, user]));
  const signedBy = async (id: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT body, spec FROM job_message WHERE id = $1`, [id])).rows[0]);
  it('a type with no template (an arrival notice) is signed when the draft is made, so the person reads the final text and sends it with one click, signed once', async () => {
    jobId = (await A.post('/jobs/from-documents', body)).body.id as string;
    await A.req('PUT', '/settings/email-signature', { signature: SIG });
    await connectMailbox(A, aEmail);
    await assign(jobId, aId);                                                // nobody signed in makes this draft: the job's assignee is who will read and send it
    const id = await draft({ body: 'Your cargo arrives on 2026-12-05.' });
    const d = await view(A, jobId, id);
    expect(d.body).toBe(`Your cargo arrives on 2026-12-05.\n\n${SIG}`);       // the approver sees the signature already
    expect((await signedBy(id)).spec.signed).toEqual({ user_id: aId, text: SIG });
    const before = fake.sent.length;
    const ok = await A.post(`/job-messages/${id}/send`, { content_hash: d.content_hash });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);                    // no "read it again"
    const sent = mimeParts(fake.sent[before]!.raw);
    expect(sent).toHaveLength(1);                                           // English stays plain text
    expect(sent[0]!.text).toBe(`Your cargo arrives on 2026-12-05.\n\n${SIG}`);
    expect(sent[0]!.text.match(/Aisha — Documentation/g)).toHaveLength(1);  // once
  });
  it('a draft a signed-in person makes carries THEIR signature, whoever the job is assigned to', async () => {
    await assign(jobId, null);
    const id = await withTenant(db, T, async (tx) => {
      await tx.query(`SELECT set_config('app.user_id', $1, true)`, [aId]);
      return (await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'arrival_notice', ARRAY['sara@argus.example'], '[X] Notice', 'Made by a person.', 'user:test') RETURNING id`, [jobId])).rows[0].id as string;
    });
    expect((await signedBy(id)).body).toBe(`Made by a person.\n\n${SIG}`);
    expect((await A.post(`/job-messages/${id}/send`, { content_hash: (await view(A, jobId, id)).content_hash })).status).toBe(200);
  });
  it('the signature is asked about again only when it changed after the draft was made: edited in Settings, or somebody else is sending', async () => {
    await assign(jobId, aId);
    const id = await draft({ body: 'Second notice.' });
    const first = await view(A, jobId, id);
    expect(first.body).toBe(`Second notice.\n\n${SIG}`);
    const NEW = 'Aisha K. — Documentation Lead';
    await A.req('PUT', '/settings/email-signature', { signature: NEW });
    const before = fake.sent.length;
    const r = await A.post(`/job-messages/${id}/send`, { content_hash: first.content_hash });
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toMatch(/Your signature was added at the end of this message\. Read it again, then send\./);
    expect(fake.sent.length).toBe(before);                                  // nothing went
    const second = await view(A, jobId, id);
    expect(second.body).toBe(`Second notice.\n\n${NEW}`);                   // swapped, not stacked
    expect(second.content_hash).not.toBe(first.content_hash);
    expect((await A.post(`/job-messages/${id}/send`, { content_hash: first.content_hash })).status).toBe(409);   // the old approval does not apply
    expect((await A.post(`/job-messages/${id}/send`, { content_hash: second.content_hash })).status).toBe(200);
    await A.req('PUT', '/settings/email-signature', { signature: SIG });
  });
  it('a person with no signature who sends a draft written for someone else is asked once, and the other person’s signature is taken off', async () => {
    await connectMailbox(B, bEmail);
    await assign(jobId, aId);
    const id = await draft({ body: 'Third notice.' });
    const first = await view(B, jobId, id);
    expect(first.body).toBe(`Third notice.\n\n${SIG}`);
    expect((await B.post(`/job-messages/${id}/send`, { content_hash: first.content_hash })).status).toBe(409);
    const second = await view(B, jobId, id);
    expect(second.body).toBe('Third notice.');
    const before = fake.sent.length;
    expect((await B.post(`/job-messages/${id}/send`, { content_hash: second.content_hash })).status).toBe(200);
    expect(fake.sent.length).toBe(before + 1);
  });
  it('a person with no signature is not interrupted on a draft nobody signed; a person who already ended the text with their signature is not asked again', async () => {
    await assign(jobId, null);
    const id = await draft({ body: 'Plain notice.' });
    const before = fake.sent.length;
    expect((await B.post(`/job-messages/${id}/send`, { content_hash: (await view(B, jobId, id)).content_hash })).status).toBe(200);
    expect(fake.sent.length).toBe(before + 1);
    const signed = await draft({ body: `Notice.\n\n${SIG}` });
    expect((await A.post(`/job-messages/${signed}/send`, { content_hash: (await view(A, jobId, signed)).content_hash })).status).toBe(200);
  });
  it('a draft written again from the Template dropdown keeps the signature', async () => {
    const j = (await A.post('/jobs/from-documents', body)).body.id as string;
    await A.get(`/jobs/${j}/checklist`);
    const m = (await A.post(`/jobs/${j}/checklist/request`)).body.message_id as string;
    const one = await view(A, j, m);
    expect(one.body.endsWith(`\n\n${SIG}`)).toBe(true);
    const again = (await A.post(`/job-messages/${m}/template`, { layer: 'default' })).body.body as string;
    expect(again.endsWith(`\n\n${SIG}`)).toBe(true);
    expect(again.match(/Aisha — Documentation/g)).toHaveLength(1);
  });
  it('a locked company template’s signature is the company’s: the sender’s own is not added after it, and nobody is asked to read it again', async () => {
    expect((await M.req('PUT', url('document_request', 'en', 'company'), { subject: 'Company [{{job_number}}]', body: 'Company wording {{customer_name}}\n{{requested_documents}}', signature: 'Legal: this email is confidential.' })).status).toBe(200);
    await M.post(url('document_request', 'en', 'lock'), { locked: true });
    const j = (await A.post('/jobs/from-documents', body)).body.id as string;
    await A.get(`/jobs/${j}/checklist`);
    const m = (await A.post(`/jobs/${j}/checklist/request`)).body.message_id as string;
    const d = await view(A, j, m);
    expect(d.body).toMatch(/\n\nLegal: this email is confidential\.$/);
    expect(d.body).not.toMatch(/Aisha/);
    const before = fake.sent.length;
    expect((await A.post(`/job-messages/${m}/send`, { content_hash: d.content_hash })).status).toBe(200);
    expect(mimeParts(fake.sent[before]!.raw)[0]!.text).toMatch(/Legal: this email is confidential\.$/);
    await M.post(url('document_request', 'en', 'lock'), { locked: false }); await M.req('DELETE', url('document_request', 'en', 'company'));
  });
});

describe('an Arabic email goes out as text and HTML made from the one approved text', () => {
  it('the HTML is right to left with the references kept in order; the plain part is the approved text; the two are the same words', async () => {
    const j = (await A.post('/jobs/from-documents', body)).body.id as string;
    await withTenant(db, T, (tx) => tx.query(`UPDATE job SET assignee_user_id = NULL WHERE id = $1`, [j]));   // nobody's signature goes on this one
    const text = 'السيد/السيدة شركة أرغوس للتجارة،\n\nلمتابعة J-26-00777، الحجز BKG-SYN-77، بوليصة الشحن SWB-SYN-3001 نحتاج إلى المستندات التالية:\n\n  - الفاتورة التجارية\n  - قائمة التعبئة (الحاوية MSKU1234565, TGHU3456786)\n\nالوصول المتوقع 2026-12-05 في ميناء Hamad Port.\n\nمع أطيب التحيات،\nDemo Forwarder W.L.L';
    const id = await withTenant(db, T, async (tx) => (await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by, language) VALUES (app_current_tenant(), $1, 'arrival_notice', ARRAY['sara@argus.example'], '[J-26-00777] إشعار', $2, 'service:test', 'ar') RETURNING id`, [j, text])).rows[0].id as string);
    const before = fake.sent.length;
    const r = await B.post(`/job-messages/${id}/send`, { content_hash: (await view(B, j, id)).content_hash });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const raw = fake.sent[before]!.raw;
    expect(raw).toMatch(/^Content-Type: multipart\/alternative; boundary=/m);
    const [plain, html] = mimeParts(raw);
    expect(plain).toMatchObject({ type: 'text/plain', text });              // the approved text, exactly
    expect(html!.type).toBe('text/html');
    expect(textOfHtml(html!.text)).toBe(plain!.text);                       // the same words in the HTML
    expect(html!.text).toMatch(/<html lang="ar" dir="rtl">/);
    expect(html!.text).toMatch(/<div dir="rtl" lang="ar"/);
    for (const ref of ['J-26-00777', 'BKG-SYN-77', 'SWB-SYN-3001', 'MSKU1234565', 'TGHU3456786', '2026-12-05', 'Hamad Port', 'Demo Forwarder W.L.L']) expect(html!.text, ref).toContain(`<bdi dir="ltr">${ref}</bdi>`);
    expect(await withTenant(db, T, async (t) => (await t.query(`SELECT status, body FROM job_message WHERE id = $1`, [id])).rows[0])).toEqual({ status: 'sent', body: text });   // what is stored is the approved text, not the HTML
  });
  it('two languages in one email: the English block left to right, the Arabic block right to left, still the approved text', async () => {
    const j = (await A.post('/jobs/from-documents', body)).body.id as string;
    await withTenant(db, T, (tx) => tx.query(`UPDATE job SET assignee_user_id = NULL WHERE id = $1`, [j]));   // nobody's signature goes on this one
    const text = `Dear Argus, job J-26-00777.\n\n————————————\n\nالسيد أرغوس، الشحنة J-26-00777.`.replace('\n\n————————————\n\n', '\n\n————————————\n\n');
    const id = await withTenant(db, T, async (tx) => (await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by, language) VALUES (app_current_tenant(), $1, 'arrival_notice', ARRAY['sara@argus.example'], '[J] Notice', $2, 'service:test', 'both') RETURNING id`, [j, text])).rows[0].id as string);
    const before = fake.sent.length;
    expect((await B.post(`/job-messages/${id}/send`, { content_hash: (await view(B, j, id)).content_hash })).status).toBe(200);
    const [plain, html] = mimeParts(fake.sent[before]!.raw);
    expect(plain!.text).toBe(text); expect(textOfHtml(html!.text)).toBe(text);
    expect(html!.text).toMatch(/<div dir="ltr" lang="en"/); expect(html!.text).toMatch(/<div dir="rtl" lang="ar"/);
  });
});

// ───────────────────────── partner_name, and no customer_name for a partner ─────────────────────────
describe('a template saved before customer_name was taken away from the types that go to a partner, a haulier or a supplier', () => {
  const OLD = { subject: '[{{job_number}}] Rates for {{customer_name}}', body: 'Dear {{customer_name}},\n\nShipment:\n{{shipment_details}}\n\nBy {{reply_deadline}}.' };
  it('is refused if someone tries to save one now, naming partner_name', async () => {
    for (const k of ['partner_request', 'truck_request', 'supplier_request']) {
      const r = await put(M, k, 'en', 'company', { subject: 'x', body: 'Dear {{customer_name}}' });
      expect(r.status, k).toBe(400);
      expect(JSON.stringify(r.body), k).toMatch(/did you mean \{\{partner_name\}\}\?/);
    }
    expect((await put(M, 'partner_request', 'en', 'company', { subject: 'x {{partner_name}}', body: 'Dear {{partner_name}}, {{shipment_details}} {{reply_deadline}}' })).status).toBe(200);
    await M.req('DELETE', url('partner_request', 'en', 'company'));
  });
  it('one that is already saved is warned about in the editor, naming partner_name, and on the draft made from it; the customer is never filled in', async () => {
    await withTenant(db, T, (t) => t.query(`INSERT INTO email_template (tenant_id, kind, lang, scope, subject, body, updated_by) VALUES (app_current_tenant(), 'partner_request', 'en', 'company', $1, $2, 'user:old')`, [OLD.subject, OLD.body]));
    const d = (await A.get(url('partner_request', 'en'))).body;
    expect(d.warnings.company).toEqual(['{{customer_name}} is not part of this email, which goes to a partner. Use {{partner_name}}.']);
    expect(d.warnings.yours).toEqual([]);
    const job = await jobOf((await A.post('/jobs/from-documents', body)).body.id as string);
    const out = await withTenant(db, T, (tx) => composeRfqEmail(tx, null, job, 'Gulf Freight', 'Co', deadline, zone));
    expect(out.subject).toMatch(/^\[JOB-[\d-]+\] Rates for $/);                    // empty, and never the customer's name
    expect(out.body).toMatch(/^Dear ,\n\nShipment:/);
    expect(out.body + out.subject).not.toContain('Argus');
    expect(out.used).toEqual([expect.objectContaining({ source: 'company', warnings: ['{{customer_name}} is not part of this email, which goes to a partner. Use {{partner_name}}.'] })]);
    await withTenant(db, T, (t) => t.query(`DELETE FROM email_template WHERE kind = 'partner_request' AND updated_by = 'user:old'`));
  });
  it('the chaser keeps customer_name for customers; on a reminder to a partner it is empty and the saved template is warned about, naming partner_name', async () => {
    const j = (await A.post('/jobs/from-documents', body)).body.id as string;
    const partner = await withTenant(db, T, async (t) => (await t.query(`INSERT INTO freight_partner (tenant_id, name, kind, country, emails) VALUES (app_current_tenant(), 'Gulf Freight Partners', 'other', 'QA', ARRAY['rates@gulf.example']) RETURNING id`)).rows[0].id as string);
    const rfq = await withTenant(db, T, async (t) => (await t.query(`INSERT INTO job_message (tenant_id, job_id, kind, partner_id, to_addrs, subject, body, created_by, status, sent_at) VALUES (app_current_tenant(), $1, 'rfq', $2, ARRAY['rates@gulf.example'], '[X] Rate request', 'q', 'user:test', 'sent', now() - interval '4 days') RETURNING id`, [j, partner])).rows[0].id as string);
    const quote = await withTenant(db, T, async (t) => (await t.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by, status, sent_at) VALUES (app_current_tenant(), $1, 'customer_quote', ARRAY['sara@argus.example'], '[X] Our quotation', 'q', 'user:test', 'sent', now() - interval '4 days') RETURNING id`, [j])).rows[0].id as string);
    await withTenant(db, T, (t) => t.query(`INSERT INTO email_template (tenant_id, kind, lang, scope, subject, body, updated_by) VALUES (app_current_tenant(), 'chase', 'en', 'company', '{{reply_subject}}', 'Dear {{customer_name}} / {{partner_name}}: still waiting for {{what_we_sent}}.', 'user:old')`));
    const job = await jobOf(j);
    const toPartner = await withTenant(db, T, (tx) => composeChaseEmail(tx, job, { of: rfq, step: 1 }, { lang: 'en', userId: null }));
    expect(toPartner.body).toBe('Dear  / Gulf Freight Partners: still waiting for our request for a price.');   // the customer's name is not there
    expect(toPartner.body).not.toContain('Argus');
    expect(toPartner.used[0]!.warnings?.[0]).toMatch(/Use \{\{partner_name\}\}/);
    const toCustomer = await withTenant(db, T, (tx) => composeChaseEmail(tx, job, { of: quote, step: 1 }, { lang: 'en', userId: null }));
    expect(toCustomer.body).toBe('Dear Argus Trading / : still waiting for our quotation.');
    await withTenant(db, T, (t) => t.query(`DELETE FROM email_template WHERE updated_by = 'user:old'`));
  });
});
