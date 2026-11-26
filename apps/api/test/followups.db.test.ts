import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutViewer, withTenant, type Db } from '@marsa/db';
import {
  addHoliday, alsoHolds, applyDocReply, checklistView, classifyDocReply, draftRequest, ensureChecklist, followupsFromMail, followupTick, jobMessageHash, onDocMessageSent,
  markReceived, recordThreadMessage, saveTemplate, calendarFor, type Actor,
} from '@marsa/module-workflow';
import { FakeGraph } from '../../../packages/mail/test/fake-graph.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Requested documents and smart follow-ups (docs/guides/document-followups.md): the checklist, the follow-up rules, reading the customer's answer, and the threading of every reminder.
 * Times are Doha (UTC+3, Friday + Saturday weekend). The week used: Sun 29 Nov 2026 is the day the documents are requested (10:00 local = 07:00 UTC).
 */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, fake: FakeGraph;
let owner: { id: string; email: string }, manager: { id: string; email: string }, sara: { id: string; email: string }, docs: { id: string; email: string };
let S: Client;
const at = (iso: string) => new Date(iso);
const SUN = at('2026-11-29T07:00:00Z'), MON = at('2026-11-30T07:00:00Z'), TUE = at('2026-12-01T07:00:00Z'), WED = at('2026-12-02T07:00:00Z'), THU = at('2026-12-03T07:00:00Z');
const FIVE: Actor = { label: 'user:test', userId: null, role: 'owner', functions: ['documentation'] };
const INV = 'commercial_invoice', PL = 'packing_list', BL = 'final_bill_of_lading', COO = 'certificate_of_origin';
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withoutViewer(() => withTenant(db, T, fn));
let n = 0;

/** A job in Documentation with a shipment file, a customer, an owner, the 4-document template, and (optionally) the customer thread. */
async function mkJob(o: { thread?: boolean; email?: string; types?: string[] } = {}) {
  n++;
  const customerEmail = o.email ?? `buyer${n}.${run}@argus.example`;
  const id = (await S.post('/jobs', { customer_name: `Argus ${n}`, customer_email: customerEmail, mode: 'FCL', direction: 'import', origin_country: 'CN', destination_country: 'QA', container_count: 1, container_type: '40HC' })).body.id as string;
  const shipment = await tx(async (t) => {
    const sid = (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`FU-${run}-${n}`])).rows[0].id as string;
    await t.query(`UPDATE job SET shipment_id = $2, current_department = 'documentation', stage = 'file_opened', assignee_user_id = $3 WHERE id = $1`, [id, sid, docs.id]);
    if (o.thread) await recordThreadMessage(t, id, { rfcId: `<q${n}-${run}@us.example>`, subject: 'Documents for AB1', from: sara.email, to: [customerEmail], cc: [`ahmed.${run}@docs.example`], holder: null });
    return sid;
  });
  await tx(async (t) => {
    await t.query(`DELETE FROM doc_checklist_template`);
    await saveTemplate(t, FIVE, { name: `all-${n}`, mode: `FCL`, direction: 'import', docTypes: o.types ?? [INV, PL, BL, COO] }).catch(() => undefined);
    await ensureChecklist(t, id);
  });
  return { id, shipment, customerEmail };
}
/** The customer thread: the cc list comes from the thread (the trigger fills it into drafts). */
async function request(job: { id: string }, now: Date) {
  return tx(async (t) => {
    const mid = (await draftRequest(t, FIVE, job.id))!;
    await t.query(`UPDATE job_message SET status = 'sent', sent_at = $2 WHERE id = $1`, [mid, now]);
    await onDocMessageSent(t, mid, now);
    return mid;
  });
}
const addDoc = (shipment: string, type: string | null, status = 'applied') => tx(async (t) => (await t.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_source, status) VALUES (app_current_tenant(), $1, $2, 'user', $3) RETURNING id`, [shipment, type, status])).rows[0].id as string);
const tick = (now: Date) => tx((t) => followupTick(t, now));
const view = (id: string) => tx((t) => checklistView(t, id));
const status = async (id: string) => Object.fromEntries((await view(id)).items.map((i) => [i.doc_type, i.status]));
const drafts = (id: string) => tx(async (t) => (await t.query(`SELECT id, kind, status, subject, body, cc_addrs, to_addrs FROM job_message WHERE job_id = $1 AND kind = 'doc_followup' ORDER BY created_at`, [id])).rows);
const openTasks = (like: string) => tx(async (t) => (await t.query(`SELECT user_id, title, detail FROM user_task WHERE status = 'open' AND title LIKE $1`, [like])).rows);
const reply = async (id: string, body: string, now: Date, subject = 'Re: Documents') => tx(async (t) => { const r = classifyDocReply({ subject, body }, now, await calendarFor(t, { customer_email: null, customer_name: null })); return r ? applyDocReply(t, id, r, now) : null; });
const sentFollowup = (job: { id: string }, now: Date) => tx(async (t) => { const d = (await t.query(`SELECT id FROM job_message WHERE job_id = $1 AND kind = 'doc_followup' AND status = 'draft'`, [job.id])).rows[0]; await t.query(`UPDATE job_message SET status = 'sent', sent_at = $2 WHERE id = $1`, [d.id, now]); await onDocMessageSent(t, d.id, now); return d.id as string; });

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Followups');
  fake = await new FakeGraph().start();
  Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  api = await startApi(testDeps(db));
  owner = await newUser(db, T, 'owner', { email: `owner.${run}@us.example` });
  manager = await newUser(db, T, 'manager', { email: `manager.${run}@us.example` });
  sara = await newUser(db, T, 'staff', { department: 'sales', email: `sara.${run}@us.example` });
  docs = await newUser(db, T, 'staff', { department: 'documentation', email: `docs.${run}@us.example` });
  S = await new Client(api.base).signIn(sara.email);
  await tx((t) => t.query(`DELETE FROM public_holiday`));
});
afterAll(async () => { await api.close(); await fake.stop(); await db.end(); });

describe('the checklist starts from a template, and from nothing invented', () => {
  it('a company with no template and no rules gets an empty checklist; the template decides otherwise', async () => {
    const empty = await tx(async (t) => { await t.query(`DELETE FROM doc_checklist_template`); return null; }).then(async () => {
      const j = (await S.post('/jobs', { customer_name: 'Nobody', customer_email: `x.${run}@y.example`, mode: 'LCL', direction: 'export', origin_country: 'QA', destination_country: 'KR', volume_cbm: 1 })).body.id as string;
      await tx(async (t) => { await t.query(`UPDATE job SET current_department = 'documentation' WHERE id = $1`, [j]); await ensureChecklist(t, j); });
      return (await view(j)).items;
    });
    expect(empty).toEqual([]);
    const job = await mkJob();
    expect(Object.keys(await status(job.id)).sort()).toEqual([BL, COO, INV, PL].sort());
    expect(Object.values(await status(job.id))).toEqual(['not_requested', 'not_requested', 'not_requested', 'not_requested']);
  });
});

describe('scenario 1: four requested, two arrive', () => {
  it('2 received; the reminder names only the other 2, in the same thread, with the stored CC list', async () => {
    const job = await mkJob({ thread: true });
    await request(job, SUN);
    expect(Object.values(await status(job.id))).toEqual(['requested', 'requested', 'requested', 'requested']);
    await addDoc(job.shipment, INV); await addDoc(job.shipment, PL);
    expect(await tick(at('2026-11-30T07:00:00Z'))).not.toEqual(expect.arrayContaining([expect.stringMatching(/reminder drafted/)])); // Monday: nothing due yet
    const out = await tick(TUE);
    expect(out.some((l) => /reminder drafted/.test(l))).toBe(true);
    const s = await status(job.id);
    expect(s).toMatchObject({ [INV]: 'received', [PL]: 'received', [BL]: 'requested', [COO]: 'requested' });
    const [d] = await drafts(job.id);
    expect(d.body).toMatch(/Final B\/L/); expect(d.body).toMatch(/Certificate of origin/);
    expect(d.body).not.toMatch(/Commercial invoice|Packing list/);
    expect(d.body).toContain(`FU-${run}`.slice(0, 0) + (await tx(async (t) => (await t.query(`SELECT reference FROM job WHERE id = $1`, [job.id])).rows[0].reference)));
    expect(d.subject).toBe('Re: Documents for AB1');
    expect(d.cc_addrs).toEqual([`ahmed.${run}@docs.example`]);
    expect((await view(job.id))).toMatchObject({ received: 2, total: 4 });
  });
});

describe('scenario 2 to 5: reading what the customer says', () => {
  it('2: "I will send in 2 days": nothing before then; after the next working morning the reminder lists what remains', async () => {
    const job = await mkJob(); await request(job, SUN);
    await reply(job.id, 'Hi, I will send everything in 2 days.', MON);
    const v = await view(job.id);
    expect(v.items.every((i) => i.status === 'promised' && i.promised_by === '2026-12-02' && /in 2 days/.test(i.promise_quote ?? ''))).toBe(true);
    for (const t of [TUE, WED]) await tick(t);
    expect(await drafts(job.id)).toHaveLength(0);
    await tick(THU);
    const [d] = await drafts(job.id);
    expect(d.body).toMatch(/Commercial invoice/); expect(d.body).toMatch(/Certificate of origin/);
  });

  it('3: a promised date after the SI cut-off raises a task at once', async () => {
    const job = await mkJob(); await request(job, SUN);
    await tx((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'si_cutoff', $2, 'Asia/Qatar')`, [job.shipment, '2026-12-01T12:00:00Z']));
    await reply(job.id, 'We will send the documents by Sunday 6 December.', MON);
    const tasks = await openTasks(`%customer promised%`);
    expect(tasks.some((x) => /promised .* on 2026-12-06, cut-off is 2026-12-01/.test(x.title))).toBe(true);
  });

  it('4: "soon": a task to confirm the date with a suggestion, and a 2-working-day pause', async () => {
    const job = await mkJob(); await request(job, SUN);
    await reply(job.id, 'We will send them soon.', MON);
    expect((await openTasks(`%confirm a date%`)).some((x) => /suggested: 2026-12-03/.test(x.detail))).toBe(true);
    await tick(TUE);
    expect(await drafts(job.id)).toHaveLength(0);
    await tick(WED);
    expect(await drafts(job.id)).toHaveLength(1);
  });

  it('5: "already sent": found on the file → linked and received; not found → a task and a pause', async () => {
    const job = await mkJob({ types: [INV, PL] }); await request(job, SUN);
    await addDoc(job.shipment, INV, 'review'); // arrived but not yet reconciled
    await reply(job.id, 'I already sent the invoice last week.', MON);
    expect((await status(job.id))[INV]).toBe('received');
    await reply(job.id, 'I already sent the packing list last week.', MON);
    expect((await status(job.id))[PL]).toBe('requested');
    expect((await openTasks(`%was already sent, but it is not in the mailboxes%`)).length).toBeGreaterThan(0);
    await tick(TUE);
    expect(await drafts(job.id)).toHaveLength(0); // paused until a person decides
  });

  it('a customer who cannot provide something, or asks a question, pauses reminders until a person decides or replies', async () => {
    const job = await mkJob(); await request(job, SUN);
    await reply(job.id, 'We do not have a certificate of origin for this one.', MON);
    expect((await openTasks(`%cannot provide Certificate of origin%`)).length).toBe(1);
    await reply(job.id, 'Which consignee name should be on the packing list?', MON);
    await tick(THU);
    const d = await drafts(job.id);
    expect(d).toHaveLength(0); // the question holds everything until someone replies
  });
});

describe('scenario 6 and 7: what counts as received', () => {
  it('an item a person marked received by hand stays received (no file behind it); one whose file disappeared goes back to waiting', async () => {
    const job = await mkJob({ types: [INV, PL] }); await request(job, SUN);
    const items = (await view(job.id)).items;
    await tx((t) => markReceived(t, FIVE, job.id, items.find((i) => i.doc_type === INV)!.id));
    const d = await addDoc(job.shipment, PL);
    await tick(MON);
    expect(await status(job.id)).toMatchObject({ [INV]: 'received', [PL]: 'received' });
    await tx((t) => t.query(`UPDATE document SET status = 'rejected' WHERE id = $1`, [d]));
    await tick(TUE);
    expect(await status(job.id)).toMatchObject({ [INV]: 'received', [PL]: 'received_problem' });
    await tx((t) => t.query(`DELETE FROM document WHERE id = $1`, [d]));
    await tick(TUE);
    expect(await status(job.id)).toMatchObject({ [INV]: 'received', [PL]: 'requested' });
  });
  it('6: one PDF holding the invoice and the packing list ticks both', async () => {
    const job = await mkJob({ types: [INV, PL, BL] }); await request(job, SUN);
    const d = await addDoc(job.shipment, INV);
    await tx((t) => alsoHolds(t, FIVE, d, PL));
    await tick(MON);
    expect(await status(job.id)).toMatchObject({ [INV]: 'received', [PL]: 'received', [BL]: 'requested' });
  });
  it('7: an unreadable scan is "received with a problem" and is still chased, saying so', async () => {
    const job = await mkJob({ types: [INV, PL] }); await request(job, SUN);
    await addDoc(job.shipment, INV, 'failed'); await addDoc(job.shipment, PL);
    await tick(TUE);
    expect(await status(job.id)).toMatchObject({ [INV]: 'received_problem', [PL]: 'received' });
    expect((await view(job.id)).received).toBe(1);
    const [d] = await drafts(job.id);
    expect(d.body).toMatch(/Commercial invoice \(the copy we received could not be read/);
    expect(d.body).not.toMatch(/Packing list/);
  });
  it('a file that matches no item is noted; one that cannot be classified is a task, never a guess', async () => {
    const job = await mkJob({ types: [INV] }); await request(job, SUN);
    await addDoc(job.shipment, 'dg_declaration'); await addDoc(job.shipment, null, 'triage');
    await tick(MON);
    const ev = await tx(async (t) => (await t.query(`SELECT kind FROM job_event WHERE job_id = $1 AND kind LIKE 'checklist.un%'`, [job.id])).rows.map((r) => r.kind));
    expect(ev.sort()).toEqual(['checklist.unclassified', 'checklist.unlisted']);
    expect((await openTasks('%could not be classified%')).length).toBeGreaterThan(0);
  });
});

describe('scenario 8: an out-of-office reply is not a reply', () => {
  it('with a return date: reminders wait until then; a return after the cut-off raises a task', async () => {
    const job = await mkJob(); await request(job, SUN);
    await tx((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'vgm_cutoff', $2, 'Asia/Qatar')`, [job.shipment, '2026-12-08T12:00:00Z']));
    await reply(job.id, 'I am out of office until 10 December with no access to email.', MON, 'Automatic reply: Documents');
    expect((await openTasks('%customer is away until 2026-12-10%')).length).toBe(1);
    await tick(TUE);
    await tick(at('2026-12-09T07:00:00Z'));
    expect(await drafts(job.id)).toHaveLength(0);
    expect(await status(job.id)).toMatchObject({ [INV]: 'requested' }); // it did not count as an answer
  });
});

describe('scenario 9: weekends and holidays', () => {
  it('nothing is due or drafted on Friday, Saturday or a listed holiday', async () => {
    await tx((t) => addHoliday(t, FIVE, '2026-12-14', 'Test holiday'));
    const job = await mkJob(); await request(job, at('2026-12-09T07:00:00Z')); // Wednesday: +2 working days = Sunday 13th
    const next = (await view(job.id)).items[0]!.next_followup_at!;
    expect(next).toBe('2026-12-13T06:00:00.000Z');
    for (const d of ['2026-12-11', '2026-12-12']) { await tick(at(`${d}T07:00:00Z`)); expect(await drafts(job.id)).toHaveLength(0); }
    await tick(at('2026-12-13T07:00:00Z'));
    expect(await drafts(job.id)).toHaveLength(1);
    await sentFollowup(job, at('2026-12-13T07:00:00Z')); // next: +2 working days = Mon 14 is a holiday, so Tue 15 then Wed 16
    expect((await view(job.id)).items[0]!.next_followup_at).toBe('2026-12-16T06:00:00.000Z');
    await tx((t) => t.query(`DELETE FROM public_holiday`));
  });
});

describe('scenario 10: three reminders unanswered', () => {
  it('escalates to the job owner and the Owners and Managers, and stops chasing', async () => {
    const job = await mkJob(); await request(job, SUN);
    let when = TUE;
    for (let i = 0; i < 3; i++) { await tick(when); await sentFollowup(job, when); when = at(new Date(when.getTime() + 2 * 86_400_000 + (i === 0 ? 2 * 86_400_000 : 0)).toISOString()); const nx = (await view(job.id)).items[0]!.next_followup_at!; when = new Date(new Date(nx).getTime() + 3_600_000); }
    expect((await view(job.id)).items[0]!.followup_count).toBe(3);
    const before = (await drafts(job.id)).length;
    await tick(when);
    expect((await drafts(job.id)).length).toBe(before); // no fourth reminder
    const t = await openTasks('%no answer after 3 reminders%');
    expect(new Set(t.map((x) => x.user_id))).toEqual(new Set([owner.id, manager.id, docs.id]));
    const state = (await view(job.id)).followup;
    expect(state?.stopped_reason).toBe('escalated');
    await tick(new Date(when.getTime() + 7 * 86_400_000));
    expect((await drafts(job.id)).length).toBe(before); // stopped for good until a person resumes
  });
});

describe('scenario 11: a person’s own reminder on the thread', () => {
  it('seen in the mailbox: counts as a reminder and resets the clock', async () => {
    const job = await mkJob({ thread: true }); await request(job, SUN);
    const staffMail = { messageId: `<manual-${run}@us.example>`, from: sara.email, to: [job.customerEmail], cc: [], subject: 'Re: Documents for AB1', body: 'Dear customer, kindly send the documents.', date: MON, inReplyTo: [`<q${n}-${run}@us.example>`], references: [`<q${n}-${run}@us.example>`] };
    const r = await followupsFromMail(db, T, staffMail, { now: MON, mailbox: { address: sara.email } });
    expect(r).toEqual(['manual reminder seen']);
    const v = await view(job.id);
    expect(v.items.every((i) => i.followup_count === 1 && i.last_followup_at === MON.toISOString())).toBe(true);
    expect(v.items[0]!.next_followup_at).toBe('2026-12-02T06:00:00.000Z'); // Monday + 2 working days, not Tuesday
    await tick(TUE);
    expect(await drafts(job.id)).toHaveLength(0);
    // the same mail seen again changes nothing
    expect(await followupsFromMail(db, T, staffMail, { now: MON, mailbox: { address: sara.email } })).toEqual([]);
    expect((await view(job.id)).items[0]!.followup_count).toBe(1);
  });
  it('a customer’s reply on the thread is read through the same door', async () => {
    const job = await mkJob({ thread: true }); await request(job, SUN);
    const mail = { messageId: `<cust-${run}-${n}@argus.example>`, from: job.customerEmail, to: [sara.email], cc: [], subject: 'Re: Documents for AB1', body: 'سنرسل المستندات بعد يومين', date: MON, inReplyTo: [`<q${n}-${run}@us.example>`], references: [`<q${n}-${run}@us.example>`] };
    expect(await followupsFromMail(db, T, mail, { now: MON, mailbox: { address: sara.email } })).toEqual(['promise 2026-12-02']);
    expect((await view(job.id)).items[0]).toMatchObject({ status: 'promised', promised_by: '2026-12-02' });
  });
});

describe('scenario 13: every reminder is a reply on the thread, from the sender’s mailbox, with the CC list', () => {
  it('Outlook: the reminder is a native reply-all on the latest message, listing only what is missing, copying the stored CC list', async () => {
    const job = await mkJob({ thread: true });
    // Sara's mailbox holds the conversation: connect her Outlook (fake Graph) and put the thread's message in it.
    fake.address = sara.email;
    for (const purpose of ['read', 'send'] as const) {
      fake.grantedScope = `openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read${purpose === 'send' ? ' https://graph.microsoft.com/Mail.Send' : ''}`;
      const url = new URL((await S.post('/mail/microsoft/connect', { purpose })).body.url);
      expect((await S.post('/mail/microsoft/callback', { code: 'good-code', state: url.searchParams.get('state') })).status).toBe(200);
    }
    fake.add(`Message-ID: <q${n}-${run}@us.example>\r\nFrom: ${sara.email}\r\nTo: ${job.customerEmail}\r\nSubject: Documents for AB1\r\n\r\nhello`, { folder: 'sentitems' });
    const mb = await tx(async (t) => (await t.query(`SELECT id FROM mailbox WHERE user_id = $1 AND status <> 'disconnected'`, [sara.id])).rows[0].id as string);
    await tx((t) => t.query(`UPDATE job_thread SET owner_mailbox_id = $2, owner_user_id = $3, provider = 'microsoft' WHERE job_id = $1`, [job.id, mb, sara.id]));
    await request(job, SUN);
    await addDoc(job.shipment, INV);
    await tick(TUE);
    const [d] = await drafts(job.id);
    await tx((t) => t.query(`UPDATE job SET current_department = 'sales' WHERE id = $1`, [job.id])); // Sara may send for the job (her department)
    const sent = await S.post(`/job-messages/${d.id}/send`, { content_hash: jobMessageHash({ to_addrs: d.to_addrs, cc_addrs: d.cc_addrs, subject: d.subject, body: d.body }) });
    expect(sent.body, JSON.stringify(sent.body)).toMatchObject({ status: 'sent', thread_mode: 'reply_all' });
    const r = fake.replyAlls.at(-1)!;
    expect(r.body.comment).toMatch(/Packing list/); expect(r.body.comment).not.toMatch(/Commercial invoice/);
    expect(r.body.message?.toRecipients?.map((x) => x.emailAddress.address)).toEqual([job.customerEmail]);
    expect(r.body.message?.ccRecipients?.map((x) => x.emailAddress.address)).toEqual([`ahmed.${run}@docs.example`]);
    // the send moved the clock: one reminder counted, the next one two working days later
    const it = (await view(job.id)).items.find((i) => i.doc_type === PL)!;
    expect(it.followup_count).toBe(1);
  });
});
