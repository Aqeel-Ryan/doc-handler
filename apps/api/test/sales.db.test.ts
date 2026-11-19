import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { hashMessageId } from '@marsa/mail';
import { backfillPartnerReply, handleInboundMail, hashId, missingPartnerReplies, type MailText } from '@marsa/module-workflow';
import type { Deps } from '@marsa/module-consistency';
import { FakeGoogle } from '../../../packages/mail/test/fake-google.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * The Sales flow through the real routes and a fake Gmail: partners, the enquiry, the drafts, the one-click send (Sandbox
 * redirect, content hash, double click, who may), then the replies coming back through the same matching the worker uses.
 */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, deps: Deps, fake: FakeGoogle;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: { id: string; email: string }, sales: { id: string; email: string }, ops: { id: string; email: string };
let O: Client, S: Client, P: Client;
let jobId: string, reference: string;
const NOW = new Date();
const mail = (o: Partial<MailText> & { subject: string; body: string }): MailText => ({ messageId: `<${randomUUID()}@x.test>`, from: 'sara@argus.example', fromName: 'Sara', to: [sales.email], date: NOW, inReplyTo: [], references: [], ...o });
const inbound = (m: MailText) => handleInboundMail(db, T, m, { reader: null, now: NOW, mailbox: { address: sales.email, userId: sales.id } });
/** A mail that arrives `min` minutes after the others: two replies from one partner at the very same instant have no order (in production they never do). */
const inboundLater = (min: number, m: MailText) => handleInboundMail(db, T, m, { reader: null, now: new Date(NOW.getTime() + min * 60_000), mailbox: { address: sales.email, userId: sales.id } });
const audits = (action: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM audit_entry WHERE action = $1 ORDER BY id`, [action])).rows);
const salesView = async (id = jobId) => (await S.get(`/jobs/${id}/sales`)).body;
const draft = async (kind: string, partner?: string) => (await salesView()).messages.find((m: { kind: string; partner_name: string }) => m.kind === kind && (!partner || m.partner_name === partner));
const send = (c: Client, m: { id: string; content_hash: string }) => c.post(`/job-messages/${m.id}/send`, { content_hash: m.content_hash });
const rfcOf = (id: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT rfc_message_id FROM job_message WHERE id = $1`, [id])).rows[0].rfc_message_id as string);
const enquiry = (cbm: number, cargo: string) => inbound(mail({ subject: 'Rate request', body: `Please quote LCL from Busan to Hamad port, ${cbm} cbm. Cargo: ${cargo}.` }));

const CSV = `partner,email,country,origin_country,origin_port,destination_country,destination_port,mode
Han River,rates@hanriver${run}.example,KR,KR,Busan,QA,Hamad,LCL
Pacific Cargo,quote@pacific${run}.example,KR,KR,,QA,,
`;

beforeAll(async () => {
  process.env.REGISTER_LIMIT_PER_HOUR = '1000';
  db = await setupDb();
  T = await newTenant(db, 'Sales');
  deps = testDeps(db);
  fake = await new FakeGoogle().start();
  Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  api = await startApi(deps);
  owner = await newUser(db, T, 'owner', { email: `owner.${run}@example.test` });
  sales = await newUser(db, T, 'staff', { department: 'sales', email: `sales.${run}@example.test` });
  ops = await newUser(db, T, 'staff', { department: 'operations', email: `ops.${run}@example.test` });
  O = await new Client(api.base).signIn(owner.email);
  S = await new Client(api.base).signIn(sales.email);
  P = await new Client(api.base).signIn(ops.email);
  fake.address = sales.email;
});
afterAll(async () => { await api.close(); await fake.stop(); await db.end(); });

describe('message ids', () => {
  it('the id hash used to match replies is the one the mail package uses', () => {
    for (const id of ['<A@b.c>', ' <x-1@Mail.Example> ']) expect(hashId(id)).toBe(hashMessageId(id));
  });
});

describe('the partner database', () => {
  it('belongs to Sales: Operations is refused, the Owner may; the template and an import with a bad row', async () => {
    expect((await P.get('/partners')).status).toBe(403);
    expect((await P.post('/partners/import', { csv: CSV })).status).toBe(403);
    expect((await S.get('/partners/template.csv')).status).toBe(200);
    const r = await S.post('/partners/import', { csv: `${CSV}Bad Row,not-an-email,KR,KR,,QA,,\n` });
    expect(r.body.imported).toMatchObject({ partners_added: 2, lanes_added: 2, rows_skipped: 1 });
    expect(r.body.problems).toEqual([{ line: 4, message: expect.stringMatching(/not an email/) }]);
    const list = (await O.get('/partners')).body;
    expect(list.map((p: { name: string }) => p.name)).toEqual(['Han River', 'Pacific Cargo']);
    expect(list[0].lanes[0]).toMatchObject({ origin_country: 'KR', origin_port: 'Busan', mode: 'LCL' });
    expect(await audits('partners.imported')).toHaveLength(1);
  });

  it('a partner can be switched off; settings are validated', async () => {
    const list = (await S.get('/partners')).body;
    expect((await S.req('PATCH', `/partners/${list[1].id}`, { active: false })).body.active).toBe(false);
    expect((await S.req('PATCH', `/partners/${list[1].id}`, { active: true })).body.active).toBe(true);
    expect((await S.req('PATCH', `/partners/${list[1].id}`, { emails: ['nope'] })).status).toBe(400);
    expect((await S.post('/sales/settings', { default_margin_pct: 15, rfq_wait_hours: 24, quote_currency: 'usd', quote_valid_days: 7 })).body).toMatchObject({ default_margin_pct: 15, quote_currency: 'USD' });
    expect((await S.post('/sales/settings', { default_margin_pct: 120, rfq_wait_hours: 24, quote_currency: 'USD', quote_valid_days: 7 })).status).toBe(400);
    expect((await S.post('/sales/settings', { default_margin_pct: 15, rfq_wait_hours: 24, quote_currency: 'ZZZ', quote_valid_days: 7 })).status).toBe(400);
  });
});

describe('from an enquiry to drafts, and a person’s click to send', () => {
  it('an enquiry email makes a job whose requests are drafts; other departments cannot see prices or the Sales panel', async () => {
    const out = await inbound(mail({ subject: 'Rate request', body: 'Please quote LCL from Busan to Hamad port. Cargo: auto parts, 6.5 cbm, 1,200 kgs. Cargo ready 20 Dec. Incoterm FOB.' }));
    expect(out).toMatchObject({ kind: 'enquiry', drafted: 2 });
    jobId = (out as { jobId: string }).jobId;
    reference = (out as { reference: string }).reference;
    const v = await salesView();
    expect(v.messages.map((m: { kind: string; status: string }) => [m.kind, m.status])).toEqual([['rfq', 'draft'], ['rfq', 'draft']]);
    expect(v.can_work).toBe(true);
    expect(fake.sent).toHaveLength(0); // drafting never sends
    expect((await P.get(`/jobs/${jobId}/sales`)).status).toBe(404);
    expect((await P.get(`/jobs/${jobId}`)).status).toBe(404);
    expect((await O.get(`/jobs/${jobId}/sales`)).status).toBe(200);
  });

  it('cannot send without a connected mailbox that may send', async () => {
    const m = await draft('rfq', 'Han River');
    expect((await send(S, m)).body.message).toMatch(/Connect your mailbox/);
    expect(fake.sent).toHaveLength(0);
  });

  it('connect Gmail with sending allowed', async () => {
    const url = new URL((await S.post('/mail/google/connect', { purpose: 'read' })).body.url);
    await S.post('/mail/google/callback', { code: 'good-code', state: url.searchParams.get('state') });
    const sendUrl = new URL((await S.post('/mail/google/connect', { purpose: 'send' })).body.url);
    fake.grantedScope = 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send';
    await S.post('/mail/google/callback', { code: 'good-code', state: sendUrl.searchParams.get('state') });
    const v = await salesView();
    expect(v.mailbox).toMatchObject({ connected: true, can_send: true, address: sales.email });
    expect(v.sandbox).toBe(true);
  });

  it('Operations cannot send Sales mail even with a mailbox of their own: the job is not theirs', async () => {
    const m = await draft('rfq', 'Han River');
    expect((await send(P, m)).status).toBeGreaterThanOrEqual(400);
    expect(fake.sent).toHaveLength(0);
  });

  it('one click sends exactly what is stored, redirected to the Owner while Sandbox is on', async () => {
    const m = await draft('rfq', 'Han River');
    const r = await send(S, m);
    expect(r.body).toMatchObject({ status: 'sent', sandbox: true, delivered_to: [owner.email] });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]!.raw).toMatch(new RegExp(`^To: ${owner.email}$`, 'm'));
    // The subject carries the route (→), so it is MIME-encoded in the raw mail; the stored record shows what was delivered.
    const rec = await withTenant(db, T, async (tx) => (await tx.query(`SELECT subject, delivered_subject, delivered_to, sandbox FROM job_message WHERE id = $1`, [m.id])).rows[0]);
    expect(rec).toMatchObject({ delivered_subject: `[SANDBOX] ${rec.subject}`, delivered_to: [owner.email], sandbox: true });
    expect(fake.sent[0]!.raw).not.toContain(`hanriver${run}`);
    const [a] = await audits('message.sent');
    expect(a).toMatchObject({ actor: `user:${sales.id}` });
    expect(a!.data).toMatchObject({ kind: 'rfq', sandbox: true, to: [`rates@hanriver${run}.example`] });
    expect(await draft('rfq', 'Han River')).toMatchObject({ status: 'sent' });
  });

  it('a double click sends once; a sent message cannot be sent or edited again', async () => {
    const m = await draft('rfq', 'Pacific Cargo');
    const before = fake.sent.length;
    const [a, b] = await Promise.all([send(S, m), send(S, m)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(fake.sent.length - before).toBe(1);
    expect((await send(S, m)).status).toBe(409);
    expect((await S.req('PATCH', `/job-messages/${m.id}`, { body: 'late edit' })).status).toBe(409);
  });

  it('a draft edited after it was opened is refused until it is read again', async () => {
    const id = ((await enquiry(2, 'books')) as { jobId: string }).jobId;
    const m = (await salesView(id)).messages[0];
    expect((await S.req('PATCH', `/job-messages/${m.id}`, { subject: 'Edited subject' })).status).toBe(200);
    const before = fake.sent.length;
    const r = await send(S, m); // the hash the person saw is now stale
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/changed after you opened it/);
    expect(fake.sent.length).toBe(before);
    expect((await S.post(`/job-messages/${m.id}/discard`)).status).toBe(200);
    expect((await salesView(id)).messages.find((x: { id: string }) => x.id === m.id)).toBeUndefined();
  });

  it('an address that is not an address is refused before anything is sent', async () => {
    const id = ((await enquiry(3, 'tiles')) as { jobId: string }).jobId;
    const m = (await salesView(id)).messages[0];
    await S.req('PATCH', `/job-messages/${m.id}`, { to: ['not-an-address'] });
    const fresh = (await salesView(id)).messages.find((x: { id: string }) => x.id === m.id);
    const before = fake.sent.length;
    expect((await send(S, fresh)).status).toBe(400);
    expect(fake.sent.length).toBe(before);
  });

  it('a pause on the mailbox stops it', async () => {
    const id = ((await enquiry(5, 'pipes')) as { jobId: string }).jobId;
    const m = (await salesView(id)).messages[0];
    const mailboxId = (await S.get('/mail/status')).body.mailbox.id;
    await S.post(`/mailboxes/${mailboxId}/send-pause`, { paused: true });
    expect((await send(S, m)).body.message).toMatch(/paused/);
    await S.post(`/mailboxes/${mailboxId}/send-pause`, { paused: false });
  });
});

describe('replies come back and the flow carries on', () => {
  it('the sent requests are answered: matched by the id of what was sent, then compared by itself', async () => {
    const han = await draft('rfq', 'Han River');
    const pac = await draft('rfq', 'Pacific Cargo');
    const hanId = await rfcOf(han.id);
    const pacId = await rfcOf(pac.id);
    const a = await inbound(mail({ from: `rates@hanriver${run}.example`, fromName: null, subject: `Re: [${reference}] Rate request`, inReplyTo: [hanId], references: [hanId], body: 'USD 85 per cbm, transit 26 days, ETD 28 Dec, valid until 31/01/2027.\nDestination charges: USD 100 / shipment\n Carrier: ONE' }));
    expect(a).toMatchObject({ kind: 'partner_reply', result: 'quote', compared: false });
    const b = await inbound(mail({ from: `quote@pacific${run}.example`, fromName: null, subject: `Re: [${reference}] Rate request`, inReplyTo: [pacId], references: [pacId], body: 'Destination charges: USD 100 / shipment\nWe offer USD 95/cbm. Transit 28 days. ETD 25 Dec. Valid until 31 Jan 2027. Carrier: MSC' }));
    expect(b).toMatchObject({ kind: 'partner_reply', result: 'quote', compared: true });
    const v = await salesView();
    expect(v.stage).toBe('compare');
    expect(v.quotes.map((q: { partner_name: string; converted: number; selected: boolean }) => [q.partner_name, q.converted, q.selected])).toEqual([['Han River', 652.5, true], ['Pacific Cargo', 717.5, false]] /* FOB: freight + destination (100) */);
    expect(v.suggested_id).toBe(v.quotes[0].id);
  });

  it('RECEIVED QUOTES: each reply is kept with what was read; unreadable ones are entered by hand; a partner can be answered from the job and their answer is read', async () => {
    const list = async () => (await S.get(`/jobs/${jobId}/received-quotes`)).body as Array<{ id: string; partner_name: string; outcome: string; body: string; quote: null | { unit_amount: number; unit: string; transit_days: number | null; valid_until: string | null }; followups: Array<{ status: string }> }>;
    const first = await list();
    expect(first.map((r) => [r.partner_name, r.outcome]).sort()).toEqual([['Han River', 'quote'], ['Pacific Cargo', 'quote']]);
    const han = first.find((r) => r.partner_name === 'Han River')!;
    expect(han.quote).toMatchObject({ unit_amount: 85, unit: 'per_cbm', transit_days: 26 });
    expect(han.body).toMatch(/USD 85 per cbm/); // the partner's own words, to read in the app
    // Answer Han River from the job: a draft in the usual place, never sent by itself.
    const fu = (await S.post(`/jobs/${jobId}/replies/${han.id}/followup`, { text: 'Can you hold space on the 28 Dec sailing?' })).body as { messageId: string };
    const m = (await salesView()).messages.find((x: { id: string }) => x.id === fu.messageId);
    expect(m).toMatchObject({ kind: 'quote_followup', status: 'draft', partner_name: 'Han River' });
    expect(m.body).toMatch(/hold space on the 28 Dec sailing/);
    expect((await S.post(`/jobs/${jobId}/replies/${han.id}/followup`, {})).body.messageId).toBe(fu.messageId); // one open draft per partner
    expect((await send(S, m)).status).toBe(200);
    const fuId = await rfcOf(fu.messageId);
    // Their answer carries no price we can read: it is kept, shown as unread, and a person enters the price.
    const out = await inbound(mail({ from: `rates@hanriver${run}.example`, fromName: null, subject: `Re: [${reference}] Rate request`, inReplyTo: [fuId], references: [fuId], body: 'Space is OK. Pls call me to discuss the rate.' }));
    expect(out).toMatchObject({ kind: 'partner_reply', result: 'unreadable' });
    const unread = (await list()).find((r) => r.outcome === 'unread')!;
    expect(unread).toMatchObject({ partner_name: 'Han River', body: 'Space is OK. Pls call me to discuss the rate.' });
    expect((await P.post(`/jobs/${jobId}/replies/${unread.id}/quote`, { currency: 'USD', unit_amount: 80, unit: 'per_cbm' })).status).toBe(404); // not their job to enter prices
    expect((await S.post(`/jobs/${jobId}/replies/${unread.id}/quote`, { currency: 'USD', unit_amount: 80, unit: 'per_cbm', transit_days: 25, valid_until: '2027-01-31' })).status).toBe(200);
    expect((await S.post(`/jobs/${jobId}/replies/${unread.id}/quote`, { currency: 'USD', unit_amount: 70, unit: 'per_cbm' })).status).toBe(409); // already has a quote
    const after = await list();
    expect(after.find((r) => r.id === unread.id)).toMatchObject({ outcome: 'quote', quote: { unit_amount: 80, transit_days: 25 } });
    const v = await salesView();
    expect(v.quotes.find((q: { partner_name: string }) => q.partner_name === 'Han River')).toMatchObject({ unit_amount: 80, converted: 520 }); // the newer quote from the same partner is the one compared
    // ATTACHMENTS: the partner's own rate sheet is kept as sent (after the scan), listed on the reply, and downloadable only by people who can see the job.
    const sheet = new TextEncoder().encode('lane,rate\nBusan-Hamad,USD 95/cbm\n');
    const withFile = mail({ from: `quote@pacific${run}.example`, fromName: null, subject: `Re: [${reference}] Rate request`, inReplyTo: [await rfcOf((await draft('rfq', 'Pacific Cargo')).id)], references: [], body: 'Our rate is USD 95/cbm, see the sheet attached.',
      attachmentNames: ['rates.csv', 'image001.png', 'run.exe'], attachmentFiles: () => [{ filename: 'rates.csv', mimeType: 'text/csv', bytes: sheet }, { filename: 'image001.png', mimeType: 'image/png', bytes: new Uint8Array(3) }, { filename: 'run.exe', mimeType: 'application/octet-stream', bytes: new Uint8Array(3) }] });
    withFile.references = withFile.inReplyTo;
    await handleInboundMail(db, T, withFile, { reader: null, now: new Date(NOW.getTime() + 5 * 60_000), mailbox: { address: sales.email, userId: sales.id }, files: { store: deps.store, scanner: deps.scanner } });
    const filed = ((await list()) as unknown as Array<{ id: string; body: string; files: Array<{ id: string; filename: string; size_bytes: number }> }>).find((r) => r.body.includes('see the sheet attached'))!;
    expect(filed.files).toEqual([{ id: expect.any(String), filename: 'rates.csv', size_bytes: sheet.byteLength }]); // the signature image is not a document; the .exe is refused
    const key = await withTenant(db, T, async (tx) => (await tx.query(`SELECT object_key FROM partner_reply_attachment WHERE id = $1`, [filed.files[0]!.id])).rows[0].object_key as string);
    expect(key).toBe(`partner-replies/${T}/${filed.id}/${filed.files[0]!.id}`); // under this company and this reply only
    expect(Buffer.from(await deps.store.get(key)).toString()).toBe(Buffer.from(sheet).toString()); // the original bytes, not an extract
    const url = `/jobs/${jobId}/replies/${filed.id}/attachments/${filed.files[0]!.id}`;
    expect((await S.get(url)).status).toBe(200);
    expect((await P.get(url)).status).toBe(404); // not their job to see
    expect((await S.get(`/jobs/${jobId}/replies/${filed.id}/attachments/${randomUUID()}`)).status).toBe(404);
    // A very long reply is cut at 20,000 characters and says so; a short one is not marked.
    const pacId2 = await rfcOf((await draft('rfq', 'Pacific Cargo')).id);
    await inboundLater(10, mail({ from: `quote@pacific${run}.example`, fromName: null, subject: `Re: [${reference}] Rate request`, inReplyTo: [pacId2], references: [pacId2], body: `We offer USD 95/cbm. Transit 28 days. ETD 25 Dec. Valid until 31 Jan 2027.\n${'terms and conditions '.repeat(1500)}` }));
    const all = (await list()) as unknown as Array<{ partner_name: string; body: string; truncated: boolean }>;
    const long = all.find((r) => r.body.length === 20_000)!;
    expect(long).toMatchObject({ partner_name: 'Pacific Cargo', truncated: true });
    expect(all.filter((r) => r.body.length < 20_000).every((r) => r.truncated === false)).toBe(true);
  });

  it('BACKFILL: a reply that arrived before replies were kept is stored from the mailbox; a job only changes when asked to read again', async () => {
    const id = ((await enquiry(4, 'backfill goods')) as { jobId: string }).jobId;
    const msgs = (await S.get(`/jobs/${id}/sales`)).body.messages.filter((m: { kind: string }) => m.kind === 'rfq') as Array<{ id: string; partner_name: string }>;
    const old = (n: number) => `<old-${n}-${run}@partner.example>`;
    await withTenant(db, T, async (tx) => { for (const [i, m] of msgs.entries()) await tx.query(`UPDATE job_message SET status = 'sent', replied_at = now(), reply_message_id_hash = $2 WHERE id = $1`, [m.id, hashId(old(i))]); });
    const missing = (await withTenant(db, T, (tx) => missingPartnerReplies(tx))).filter((m) => m.job_id === id);
    expect(missing).toHaveLength(msgs.length);
    const body = 'O/F USD 46/cbm\nBAF USD 9/cbm\n=> USD 55/cbm\nT/T abt 22 days';
    const asMail = (i: number) => mail({ messageId: old(i), from: 'x@partner.example', subject: 'RE: Rate request', body });
    const first = await withTenant(db, T, (tx) => backfillPartnerReply(tx, missing[0]!, asMail(msgs.findIndex((m) => m.id === missing[0]!.message_id)), { now: NOW }));
    expect(first).toEqual({ outcome: 'unread', reread: false, files: 0 }); // stored; the job is not touched
    const second = await withTenant(db, T, (tx) => backfillPartnerReply(tx, missing[1]!, asMail(msgs.findIndex((m) => m.id === missing[1]!.message_id)), { now: NOW, reread: true }));
    expect(second).toEqual({ outcome: 'quote', reread: true, files: 0 }); // read again with today's rules: the all-in price
    const got = (await S.get(`/jobs/${id}/received-quotes`)).body as Array<{ outcome: string; body: string; quote: null | { unit_amount: number; transit_days: number } }>;
    expect(got.map((r) => r.outcome).sort()).toEqual(['quote', 'unread']);
    expect(got.find((r) => r.outcome === 'quote')!.quote).toMatchObject({ unit_amount: 55, transit_days: 22 });
    expect((await withTenant(db, T, (tx) => missingPartnerReplies(tx))).filter((m) => m.job_id === id)).toHaveLength(0); // nothing left; running again does nothing
    // READ AGAIN: the stored reply with no price is read with today's rules; a quote the rules read wrongly is corrected in place, and says so.
    const rows = (await S.get(`/jobs/${id}/received-quotes`)).body as Array<{ id: string; outcome: string; quote: null | { id: string } }>;
    const unreadOne = rows.find((r) => r.outcome === 'unread')!;
    expect((await S.post(`/jobs/${id}/replies/${unreadOne.id}/reread`)).body).toEqual({ result: 'quote_added' });
    const quoted = rows.find((r) => r.outcome === 'quote')!;
    expect((await S.post(`/jobs/${id}/replies/${quoted.id}/reread`)).body).toEqual({ result: 'unchanged' });
    await withTenant(db, T, (tx) => tx.query(`UPDATE partner_quote SET unit = 'lump_sum', unit_amount = 50, total_amount = 50 WHERE id = $1`, [quoted.quote!.id])); // as an older reader got it wrong
    expect((await S.post(`/jobs/${id}/replies/${quoted.id}/reread`)).body).toEqual({ result: 'quote_corrected' });
    const fixed = ((await S.get(`/jobs/${id}/received-quotes`)).body as Array<{ id: string; quote: { unit: string; unit_amount: number; total_amount: number } }>).find((r) => r.id === quoted.id)!;
    expect(fixed.quote).toMatchObject({ unit: 'per_cbm', unit_amount: 55, total_amount: 220 });
    expect((await S.get(`/jobs/${id}`)).body.events.some((e: { kind: string; summary: string }) => e.kind === 'sourcing.quote_corrected' && /it was USD 50 in total.*it is USD 55 per cbm/.test(e.summary))).toBe(true);
    expect((await P.post(`/jobs/${id}/replies/${quoted.id}/reread`)).status).toBe(404);
  });

  it('THE SENDER CHECK RUNS ON A PARTNER’S REPLY TOO: an unverified "quote" is kept for a person but never enters the comparison', async () => {
    const id = ((await enquiry(5, 'forged quote goods')) as { jobId: string }).jobId;
    const rfqs = (await S.get(`/jobs/${id}/sales`)).body.messages.filter((m: { kind: string }) => m.kind === 'rfq') as Array<{ id: string }>;
    const rfc = `<forged-${run}@marsa.test>`;
    await withTenant(db, T, async (tx) => { for (const m of rfqs) await tx.query(`UPDATE job_message SET status = CASE WHEN id = $1 THEN 'sent' ELSE 'cancelled' END, rfc_message_id = CASE WHEN id = $1 THEN $2 END, rfc_message_id_hash = CASE WHEN id = $1 THEN $3 END WHERE id = $4`, [rfqs[0]!.id, rfc, hashId(rfc), m.id]); });
    const out = await inbound({ ...mail({ from: 'x@partner.example', fromName: null, subject: 'RE: Rate request', inReplyTo: [rfc], references: [rfc], body: 'Our rate is USD 1 per cbm all in.' }), senderUnverified: true, senderNote: 'spf=fail' });
    expect(out).toMatchObject({ kind: 'partner_reply', result: 'unreadable' });
    const replies = (await S.get(`/jobs/${id}/received-quotes`)).body as Array<{ outcome: string; body: string; quote: unknown }>;
    expect(replies).toEqual([expect.objectContaining({ outcome: 'unread', quote: null, body: expect.stringMatching(/USD 1 per cbm/) })]); // kept to read, never priced
    expect((await S.get(`/jobs/${id}/sales`)).body.quotes).toEqual([]);
    expect((await S.get(`/jobs/${id}`)).body.events.some((e: { kind: string; summary: string }) => e.kind === 'sourcing.reply_unverified' && /could not be verified.*NOT read/.test(e.summary))).toBe(true);
  });

  it('THE MODEL READS A PARTNER QUOTE AND THE RULES CHECK IT: agreement is stored in full; a disagreement about the price goes to a person with both readings', async () => {
    const PACIFIC = 'O/F USD 46/cbm\nBAF USD 9/cbm\n=> USD 55/cbm, min 1cbm. For 4cbm total USD 220\nT/T abt 22 days\nOrigin local chgs: THC USD 12/cbm.\nDest chgs not incl.';
    const model = (o: object) => ({ id: 'test:sonnet', failures: 0, async readJson() { return { outcome: 'quote', currency: 'USD', unit_amount: 55, unit: 'per_cbm', unit_said: 'cbm', transit_days: 22, etd: '', valid_until: '', carrier: '', options: [], warnings: [], not_included: ['Dest chgs not incl.'], conditions: '', confidence: 'certain',
      charges: [{ section: 'freight', label: 'All-in', currency: 'USD', amount: 55, basis: 'per_cbm', basis_said: 'cbm', qty: 0, stated_total: 220, all_in: true, part: false }, { section: 'origin', label: 'THC', currency: 'USD', amount: 12, basis: 'per_cbm', basis_said: 'cbm', qty: 0, stated_total: 0, all_in: false, part: false }], ...o }; } });
    const mkJob = async (cargo: string) => {
      const dbgOut = await inbound(mail({ subject: 'Rate request', body: `Please quote LCL from Busan to Hamad port, 4 cbm. Cargo: ${cargo}. FOB.` }));
      const id = (dbgOut as { jobId: string }).jobId;
      const rfqs = (await S.get(`/jobs/${id}/sales`)).body.messages.filter((m: { kind: string }) => m.kind === 'rfq') as Array<{ id: string }>;
      const rfc = `<model-${randomUUID()}@marsa.test>`;
      await withTenant(db, T, async (tx) => { for (const m of rfqs) await tx.query(`UPDATE job_message SET status = CASE WHEN id = $1 THEN 'sent' ELSE 'cancelled' END, rfc_message_id = CASE WHEN id = $1 THEN $2 END, rfc_message_id_hash = CASE WHEN id = $1 THEN $3 END WHERE id = $4`, [rfqs[0]!.id, rfc, hashId(rfc), m.id]); });
      return { id, rfc };
    };
    const send = (rfc: string, quoteReader: ReturnType<typeof model>, body = PACIFIC) => handleInboundMail(db, T, mail({ from: 'x@partner.example', fromName: null, subject: 'RE: Rate request', inReplyTo: [rfc], references: [rfc], body }), { reader: null, quoteReader, now: NOW, mailbox: { address: sales.email, userId: sales.id } });
    // Agreement: taken, with the structure the model returned.
    const a = await mkJob('model goods one');
    expect(await send(a.rfc, model({}))).toMatchObject({ kind: 'partner_reply', result: 'quote' });
    const ra = (await S.get(`/jobs/${a.id}/received-quotes`)).body as Array<{ outcome: string; quote: { unit_amount: number; unit_said: string; charges: Array<{ section: string }>; charge_notes: string[] } }>;
    expect(ra[0]).toMatchObject({ outcome: 'quote', quote: { unit_amount: 55, unit_said: 'cbm', charge_notes: expect.arrayContaining(['Dest chgs not incl.']) } });
    expect(ra[0]!.quote.charges.map((c) => c.section)).toEqual(['freight', 'origin']);
    // Disagreement: the model took the first part of the rate (46); the rules read 55. Nothing is taken; both go to a person.
    const b = await mkJob('model goods two');
    expect(await send(b.rfc, model({ unit_amount: 46, charges: [] }))).toMatchObject({ kind: 'partner_reply', result: 'unreadable' });
    expect((await S.get(`/jobs/${b.id}/sales`)).body.quotes).toEqual([]); // no quote in the comparison
    const rb = (await S.get(`/jobs/${b.id}/received-quotes`)).body as Array<{ id: string; outcome: string; options: Array<{ unit_amount: number; label: string }> }>;
    expect(rb[0]).toMatchObject({ outcome: 'options' });
    expect(rb[0]!.options.map((o) => [o.unit_amount, o.label])).toEqual([[46, 'Read by the model'], [55, 'Read by the rules']]);
    expect((await S.get(`/jobs/${b.id}`)).body.events.some((e: { kind: string; summary: string }) => e.kind === 'sourcing.reply_options' && /model read USD 46 per cbm and the rules read USD 55 per cbm/.test(e.summary))).toBe(true);
    // The person chooses the one that is right.
    expect((await S.post(`/jobs/${b.id}/replies/${rb[0]!.id}/quote`, { currency: 'USD', unit_amount: 55, unit: 'per_cbm', unit_said: 'cbm', notes: 'Chosen from 2 options: Read by the rules' })).status).toBe(200);
    expect((await S.get(`/jobs/${b.id}/sales`)).body.quotes[0]).toMatchObject({ unit_amount: 55, unit_said: 'cbm' });
    // The model is down: the rules read, as before.
    const c = await mkJob('model goods three');
    expect(await send(c.rfc, { id: 'test:down', failures: 0, async readJson() { return null; } } as never)).toMatchObject({ kind: 'partner_reply', result: 'quote' });
  });

  it('DESTINATION TARIFF: a FOB quote without destination charges is incomplete; with our tariff for the port it is complete and the quotation cost follows it; without, the freight total is kept and what is missing is said', async () => {
    const mkJob = async (cargo: string) => {
      const id = ((await inbound(mail({ subject: 'Rate request', body: `Please quote LCL from Busan to Hamad port, 4 cbm. Cargo: ${cargo}. FOB.` }))) as { jobId: string }).jobId;
      const rfqs = (await S.get(`/jobs/${id}/sales`)).body.messages.filter((m: { kind: string }) => m.kind === 'rfq') as Array<{ id: string }>;
      const rfc = `<tariff-${randomUUID()}@marsa.test>`;
      await withTenant(db, T, async (tx) => { for (const m of rfqs) await tx.query(`UPDATE job_message SET status = CASE WHEN id = $1 THEN 'sent' ELSE 'cancelled' END, rfc_message_id = CASE WHEN id = $1 THEN $2 END, rfc_message_id_hash = CASE WHEN id = $1 THEN $3 END WHERE id = $4`, [rfqs[0]!.id, rfc, hashId(rfc), m.id]); });
      await inbound(mail({ from: 'x@partner.example', fromName: null, subject: 'RE: Rate request', inReplyTo: [rfc], references: [rfc], body: 'Our rate is USD 80 per cbm all in. Transit 25 days. ETD 28 Dec. Valid until 31 Jan 2027. Carrier: ONE' }));
      return id;
    };
    const first = await mkJob('tariff goods one');
    let v = (await S.get(`/jobs/${first}/sales`)).body;
    expect(v.quotes[0]).toMatchObject({ converted: 320, incomplete: [expect.stringMatching(/no destination charges quoted and none in our destination tariff for Hamad \(the port is not in the tariff\)/)] });
    expect(v.suggested_id).toBeNull(); // incomplete: never suggested
    await S.post(`/jobs/${first}/stage`, { stage: 'compare' }); await S.post(`/jobs/${first}/quotes/${v.quotes[0].id}/select`);
    const noTariff = (await S.post(`/jobs/${first}/customer-quote`, { margin_pct: 10 })).body;
    expect(noTariff).toMatchObject({ cost_amount: 320, cost_basis: expect.stringMatching(/^FREIGHT ONLY \(320 USD\)\. Not in the cost: no destination charges quoted and none in our destination tariff for Hamad/) });
    // Permissions: only people who manage partners; anyone who sees jobs may read it.
    expect((await P.post('/destination-tariff', { port: 'Hamad', label: 'THC', basis: 'per_container', currency: 'USD', amount: 100 })).status).toBe(403);
    expect((await S.post('/destination-tariff', { port: 'Hamad', label: 'THC', basis: 'per_cbm', currency: 'USD', amount: 12 })).status).toBe(200);
    expect((await S.post('/destination-tariff', { port: 'Hamad Port', label: 'Delivery order', basis: 'per_bl', currency: 'USD', amount: 40, mode: 'LCL' })).status).toBe(200);
    expect((await S.post('/destination-tariff', { port: 'Hamad', label: 'FCL only', basis: 'per_container', currency: 'USD', amount: 999, mode: 'FCL' })).status).toBe(200); // does not apply to an LCL job
    expect((await S.post('/destination-tariff', { port: 'Hamad', label: 'THC', basis: 'per_cbm', currency: 'USD', amount: 14 })).status).toBe(200); // same line: replaced, not duplicated
    expect(((await S.get('/destination-tariff')).body as Array<{ label: string }>).filter((l) => l.label === 'THC')).toHaveLength(1);
    expect((await S.post('/destination-tariff/import', { csv: 'port,mode,container,charge,basis,currency,amount\nDoha,,,Handling,per shipment,USD,55\nDoha,XX,,Bad,per shipment,USD,1\n' })).body).toMatchObject({ saved: 1, problems: [{ line: 3 }] });
    // The same quote, now compared complete: freight 320 + THC 14 x 4 cbm (56) + D/O 40 = 416, FROM OUR TARIFF.
    const second = await mkJob('tariff goods two');
    v = (await S.get(`/jobs/${second}/sales`)).body;
    expect(v.quotes[0]).toMatchObject({ converted: 416, incomplete: [], compared_parts: [{ component: 'freight', amount: 320 }, { component: 'destination', amount: 96, source: 'our tariff' }] });
    expect(v.suggested_id).toBe(v.quotes[0].id);
    await S.post(`/jobs/${second}/stage`, { stage: 'compare' }); await S.post(`/jobs/${second}/quotes/${v.quotes[0].id}/select`);
    expect((await S.post(`/jobs/${second}/customer-quote`, { margin_pct: 10 })).body).toMatchObject({ cost_amount: 416, sell_amount: 457.6, cost_basis: expect.stringMatching(/destination 96 \(our tariff\)/) });
    const id = ((await S.get('/destination-tariff')).body as Array<{ id: string; label: string }>).find((l) => l.label === 'FCL only')!.id;
    expect((await S.req('DELETE', `/destination-tariff/${id}`)).status).toBe(200);
  });

  it('CHARGES AND WARNINGS: every charge line is kept, the origin charges are shown beside the compared price, and a quote its own sender warns about is never the suggestion', async () => {
    const id = ((await enquiry(7.5, 'charge goods')) as { jobId: string }).jobId;
    const rfqs = (await S.get(`/jobs/${id}/sales`)).body.messages.filter((m: { kind: string }) => m.kind === 'rfq') as Array<{ id: string; partner_name: string }>;
    const rfc = `<charges-${run}@marsa.test>`;
    await withTenant(db, T, async (tx) => {
      for (const m of rfqs) await tx.query(`UPDATE job_message SET status = CASE WHEN id = $1 THEN 'sent' ELSE 'cancelled' END, rfc_message_id = CASE WHEN id = $1 THEN $2 END, rfc_message_id_hash = CASE WHEN id = $1 THEN $3 END WHERE id = $4`, [rfqs[0]!.id, rfc, hashId(rfc), m.id]);
    });
    const body = `All-in ocean freight USD 50.00 / W/M x 7.5 = USD 375.00
ORIGIN LOCAL CHARGES (Busan, for shipper's account under FOB)
CFS / THC USD 14.00 / W/M x 7.5 = USD 105.00
B/L fee USD 45.00 / B/L
Export customs clearance USD 30.00 / shipment
Total = USD 180.00
CARRIER : ONE (our consol)
TRANSIT : approx. 30-32 days
Please note:

The 04 Dec sailing arrives after your required date of 27 Dec.
Destination charges at Hamad Port are NOT included
and are for consignee's account per local tariff.`;
    expect(await inbound(mail({ from: 'x@partner.example', fromName: null, subject: 'RE: Rate request', inReplyTo: [rfc], references: [rfc], body }))).toMatchObject({ kind: 'partner_reply', result: 'quote' });
    const [r] = (await S.get(`/jobs/${id}/received-quotes`)).body as Array<{ quote: { total_amount: number; transit_days: number; charges: Array<{ section: string; label: string; total: number }>; warnings: string[]; charge_notes: string[] } }>;
    expect(r!.quote).toMatchObject({ total_amount: 375, transit_days: 32, warnings: ['The 04 Dec sailing arrives after your required date of 27 Dec.'] });
    expect(r!.quote.charges.map((c) => [c.section, c.label, c.total])).toEqual([['freight', 'All-in ocean freight', 375], ['origin', 'CFS / THC', 105], ['origin', 'B/L fee', 45], ['origin', 'Export customs clearance', 30]]);
    expect(r!.quote.charge_notes).toEqual(['Origin local charges are for the shipper’s account.', 'Destination charges are NOT included (for the consignee’s account).']);
    const v = (await S.get(`/jobs/${id}/sales`)).body;
    expect(v.quotes[0]).toMatchObject({ other_charges: [{ section: 'origin', currency: 'USD', total: 180 }], warnings: [expect.stringMatching(/arrives after your required date/)] });
    expect(v.quotes[0].flags).toContain('The partner warns about the schedule: read their email before choosing this');
    expect(v.suggested_id).toBeNull(); // the only quote carries the partner's own warning: a person decides
    expect((await S.get(`/jobs/${id}`)).body.events.some((e: { summary: string }) => /Origin local charges: USD 180.*THE PARTNER WARNS: The 04 Dec sailing arrives after/s.test(e.summary))).toBe(true);
  });

  it('a person can pick another quote; the customer quotation is a draft until they send it', async () => {
    const v0 = await salesView();
    expect((await S.post(`/jobs/${jobId}/quotes/${v0.quotes[1].id}/select`)).status).toBe(200);
    expect((await salesView()).selected_id).toBe(v0.quotes[1].id);
    // The company default is never applied silently: with no margin confirmed, nothing is drafted.
    const none = await S.post(`/jobs/${jobId}/customer-quote`, {});
    expect(none.status).toBe(400);
    expect(none.body.message).toMatch(/Confirm the margin for this shipment/);
    expect((await S.post(`/jobs/${jobId}/customer-quote`, { margin_pct: 100 })).status).toBe(400);
    expect((await salesView()).margin).toMatchObject({ pct: null, confirmed: false });
    expect((await S.post(`/jobs/${jobId}/customer-quote`, { margin_pct: 20, note: 'Repeat customer, keep it tight' })).body).toMatchObject({ cost_amount: 748.5, sell_amount: 898.2, status: 'draft', cost_basis: expect.stringMatching(/freight 617\.5 \+ destination 131 \(our tariff\) = 748\.5/) }); // this partner's newest reply prices no destination charges: OUR tariff for Hamad (THC 14 x 6.5 cbm + delivery order 40) completes it, and the quotation says so
    expect((await salesView()).stage).toBe('quote');
    expect((await salesView()).margin).toMatchObject({ pct: 20, confirmed: true, note: 'Repeat customer, keep it tight' });
    const m = await draft('customer_quote');
    expect(m).toMatchObject({ status: 'draft', to_addrs: ['sara@argus.example'] });
    expect(m.body).not.toMatch(/Pacific|617|margin|hanriver/i);
    expect((await P.post(`/jobs/${jobId}/customer-quote`, {})).status).toBe(404);
  });

  it('sending the quotation, then the customer’s "confirmed", drafts the booking confirmation; sending that books the job', async () => {
    const q = await draft('customer_quote');
    expect((await send(S, q)).body.status).toBe('sent');
    expect((await salesView()).stage).toBe('awaiting');
    const qid = await rfcOf(q.id);
    const yes = await inbound(mail({ subject: `Re: [${reference}] Quotation`, inReplyTo: [qid], references: [qid], body: 'Confirmed, please go ahead and book.' }));
    expect(yes).toMatchObject({ kind: 'customer_reply', reply: 'accepted' });
    const booking = await draft('booking_confirmation');
    expect(booking).toMatchObject({ status: 'draft', partner_name: 'Pacific Cargo' });
    expect(booking.body).toMatch(/Consignee \/ customer: Sara/);
    expect((await send(S, booking)).body.status).toBe('sent');
    expect((await salesView()).stage).toBe('booked');
    const r = await S.post(`/jobs/${jobId}/handoff`, { to: 'documentation', note: 'Booked' });
    expect(r.status).toBe(200);
    expect((await P.get('/jobs')).body.map((j: { id: string }) => j.id)).toContain(jobId);
    expect((await P.get(`/jobs/${jobId}/sales`)).status).toBe(404); // Operations never sees the costs
    expect((await audits('message.sent')).map((x) => x.data.kind)).toEqual(expect.arrayContaining(['rfq', 'customer_quote', 'booking_confirmation']));
  });
});

describe('mail around an enquiry, through the real routes', () => {
  const from = `ask.${run}@client.example`;
  const body = 'Please quote LCL from Busan to Doha. Cargo: spare parts. 900 kg, 3 cbm. Ready 20 Dec 2026. FOB.';
  let id: string; let enquiryMail: MailText;

  it('an ambiguous port is not guessed: the Sales view shows the question and the drafted reply, and no rate request exists', async () => {
    enquiryMail = mail({ subject: 'Spare parts to Doha', body, from });
    const out = await inbound(enquiryMail);
    expect(out).toMatchObject({ kind: 'enquiry', drafted: 0, asked: true });
    id = (out as { jobId: string }).jobId;
    const v = await salesView(id);
    expect(v.open_questions).toEqual([expect.objectContaining({ field: 'destination_port', said: 'Doha', options: [expect.objectContaining({ label: 'Doha (QADOH)' }), expect.objectContaining({ label: 'Hamad (QAHMD)' })] })]);
    expect(v.messages.filter((m: { kind: string }) => m.kind === 'rfq')).toHaveLength(0);
    expect(v.messages.find((m: { kind: string }) => m.kind === 'enquiry_clarification')).toMatchObject({ status: 'draft', to_addrs: [from] });
  });

  it('an amendment waits in the view; only Sales can apply it, once, and the job then holds the new detail', async () => {
    const out = await inbound(mail({ subject: 'Re: Spare parts to Doha', body: 'Sorry, the weight is now 1,200 kg.', from, inReplyTo: [enquiryMail.messageId!], references: [enquiryMail.messageId!] }));
    expect(out).toMatchObject({ kind: 'linked', as: 'amendment' });
    const v = await salesView(id);
    expect(v.pending_amendment.changes).toEqual({ weight_kg: { from: 900, to: 1200 } });
    expect((await P.get(`/jobs/${id}/sales`)).status).toBe(404); // Operations never sees it
    expect((await P.post(`/jobs/${id}/amendment/apply`)).status).toBe(404);
    expect((await S.post(`/jobs/${id}/amendment/apply`)).status).toBe(200);
    expect((await salesView(id)).pending_amendment).toBeNull();
    expect((await S.get(`/jobs/${id}`)).body.weight_kg).toBe(1200);
    expect((await S.post(`/jobs/${id}/amendment/apply`)).status).toBe(409); // nothing left to apply
    expect((await S.post(`/jobs/${id}/amendment/dismiss`)).status).toBe(409);
  });
});

describe('a customer’s cancellation pauses the job, and only a person decides', () => {
  const from = `cancel.${run}@client.example`;
  it('the mail pauses it (visible on the job); Operations cannot resume or cancel it; Sales resumes, then confirms', async () => {
    const m = mail({ subject: 'Spare parts to Hamad', body: 'Please quote LCL from Busan to Hamad port. Cargo: cancel test. 900 kg, 3 cbm. Ready 22 Dec 2026. FOB.', from });
    const id = ((await inbound(m)) as { jobId: string }).jobId;
    expect((await inbound(mail({ subject: 'Re: Spare parts to Hamad', body: 'We are cancelling this order.', from, inReplyTo: [m.messageId!], references: [m.messageId!] })))).toMatchObject({ as: 'cancellation' });
    const j = (await S.get(`/jobs/${id}`)).body;
    expect(j.status).toBe('open');
    expect(j.details.paused).toMatchObject({ reason: 'cancel_requested', from });
    expect((await P.post(`/jobs/${id}/resume`)).status).toBe(404);
    expect((await P.post(`/jobs/${id}/cancel`, {})).status).toBe(404);
    expect((await S.post(`/jobs/${id}/sourcing/start`)).status).toBe(409); // nothing goes to partners while paused
    expect((await S.post(`/jobs/${id}/resume`)).status).toBe(200);
    expect((await S.get(`/jobs/${id}`)).body.details.paused).toBeUndefined();
    expect((await S.post(`/jobs/${id}/resume`)).status).toBe(409); // not paused any more
    expect((await S.post(`/jobs/${id}/cancel`, { reason: 'Buyer confirmed by phone' })).status).toBe(200);
    expect((await S.get(`/jobs/${id}`)).body.status).toBe('cancelled');
    expect((await S.post(`/jobs/${id}/cancel`, {})).status).toBe(409); // already closed
  });
});

describe('late changes and mail that needs a person, through the real routes', () => {
  const cust = `late.${run}@client.example`;
  it('the department that holds the job sees the late change, may enter cut-offs and apply it; Sales does not', async () => {
    const m = mail({ subject: 'Late goods', body: 'Please quote LCL from Busan to Hamad port. Cargo: late api goods. 900 kg, 3 cbm. Ready 24 Dec 2026. FOB.', from: cust });
    const id = ((await inbound(m)) as { jobId: string }).jobId;
    await S.post(`/jobs/${id}/stage`, { stage: 'booked' });
    expect((await S.post(`/jobs/${id}/handoff`, { to: 'documentation' })).status).toBe(200);
    expect((await P.get(`/jobs/${id}/late-amendment`)).body).toEqual({ proposal: null });
    expect((await inbound(mail({ subject: 'Re: Late goods', body: 'Please change the consignee on the bill of lading to Gulf Home Trading WLL.', from: cust, inReplyTo: [m.messageId!], references: [m.messageId!] })))).toMatchObject({ as: 'amendment' });
    const v = (await P.get(`/jobs/${id}/late-amendment`)).body;
    expect(v.proposal).toMatchObject({ level: 'unknown', changes: { consignee_name: { to: 'Gulf Home Trading WLL' } } });
    expect(v.can_work).toBe(true);
    expect(v.messages).toEqual([expect.objectContaining({ kind: 'amendment_request', status: 'draft' })]);
    expect((await S.get(`/jobs/${id}/late-amendment`)).status).toBe(404); // not Sales' job any more
    // Cut-offs: the right shape, the right people.
    expect((await P.post(`/jobs/${id}/cutoffs`, { si: 'tomorrow' })).status).toBe(400);
    expect((await S.post(`/jobs/${id}/cutoffs`, { si: '2027-01-02T10:00' })).status).toBe(404);
    expect((await P.post(`/jobs/${id}/cutoffs`, { si: '2020-01-02T10:00', vgm: '2020-01-02T14:00' })).status).toBe(200);
    expect((await P.get(`/jobs/${id}/late-amendment`)).body.proposal).toMatchObject({ level: 'after_cutoff', cutoffs: { source: 'entered by hand', si: '2020-01-02T10:00' } });
    // Apply: our record only.
    expect((await P.post(`/jobs/${id}/amendment/apply`)).status).toBe(200);
    expect((await P.get(`/jobs/${id}`)).body.details.parties).toEqual({ consignee_name: 'Gulf Home Trading WLL' });
    expect((await P.get(`/jobs/${id}/late-amendment`)).body).toEqual({ proposal: null });
  });

  it('mail MARSA could not read is listed for Sales only; Sales decides, once', async () => {
    const out = await inbound(mail({ subject: 'طلب عرض سعر', body: 'مرحباً، نرغب بعرض سعر لشحن حاوية من بوسان إلى ميناء حمد.', from: `ar.${run}@client.example`, fromName: 'Ahmad' }));
    expect(out).toMatchObject({ kind: 'triage' });
    const mine = ((await S.get('/inbound-triage')).body as Array<{ id: string; kind: string; from_addr: string }>).find((t) => t.from_addr === `ar.${run}@client.example`)!;
    expect(mine).toMatchObject({ kind: 'unreadable' });
    expect((await P.get('/inbound-triage')).body).toEqual([]); // Operations is not shown Sales's mail
    expect((await P.post(`/inbound-triage/${mine.id}/make-job`, {})).status).toBe(403);
    expect((await S.post(`/inbound-triage/${mine.id}/nonsense`, {})).status).toBe(400);
    expect((await S.post(`/inbound-triage/${mine.id}/as-new`, {})).status).toBe(400); // this one is not a new-or-change question
    const made = await S.post(`/inbound-triage/${mine.id}/make-job`, {});
    expect(made.status).toBe(200);
    expect((await S.get(`/jobs/${made.body.jobId}`)).body).toMatchObject({ customer_email: `ar.${run}@client.example`, customer_name: 'Ahmad' });
    expect((await S.post(`/inbound-triage/${mine.id}/dismiss`, {})).status).toBe(409);
    expect(((await S.get('/inbound-triage')).body as Array<{ id: string }>).some((t) => t.id === mine.id)).toBe(false);
  });
});
