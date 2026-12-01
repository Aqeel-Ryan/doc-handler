import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany, type Role } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import {
  acceptCustomerQuote, afterSent, AUTOMATION, cancelDraft, closeIfAllAnswered, closeSourcing, compareDueJobs, deselectQuote, draftCustomerQuote, editDraft, enterQuoteByHand, getJob, handleInboundMail, handOff, hashId, importPartners,
  jobMessages, jobRow, latestCustomerQuote, listJobs, marginFor, matchPartners, parsePartnerCsv, rankFor, salesMarginFor, salesView, selectQuote, setStage, startSourcing, WorkflowError, type Actor, type MailText,
} from '../src/index.ts';

loadEnv();
let db: Db;
let T: string;
let salesPerson: Actor;
let salesMailbox: { address: string; userId: string };
let opsPerson: Actor;

const NOW = new Date('2026-11-12T08:00:00Z');
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const mail = (o: Partial<MailText> & { subject: string; body: string }): MailText => ({ messageId: `<${randomUUID()}@customer.test>`, from: 'sara@argus.example', fromName: 'Sara Khan', to: ['sales@noor.test'], date: NOW, inReplyTo: [], references: [], ...o });

const PARTNERS = `partner,email,kind,country,origin_country,origin_port,destination_country,destination_port,mode
Han River,rates@hanriver.example,overseas_agent,KR,KR,Busan,QA,Hamad,LCL
Pacific Cargo,quote@pacific.example,overseas_agent,KR,KR,,QA,,
Seoul Express,rates@seoulexp.example,overseas_agent,KR,KR,Busan,QA,,LCL
Gulf Only FCL,fcl@gulf.example,overseas_agent,KR,KR,Busan,QA,Hamad,FCL
Wrong Lane,rates@wrong.example,overseas_agent,IN,IN,Mundra,QA,,
`;

beforeAll(async () => {
  await migrate();
  await seedReferenceTables();
  db = createPool();
  const s = await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' });
  T = s.tenantId;
  const mk = async (role: Role, department: 'sales' | 'operations') => {
    const email = `${department}.${randomUUID().slice(0, 6)}@noor.test`;
    const id: string = await tx((t) => createUser(t, { email, displayName: `${department} person`, role, department, password: 'a-long-password-1' }, 'test'));
    return { actor: { label: `user:${id}`, userId: id, role, functions: department === 'operations' ? ['documentation', 'operations'] : [department] } as Actor, email, id };
  };
  const s1 = await mk('staff', 'sales');
  salesPerson = s1.actor;
  salesMailbox = { address: s1.email, userId: s1.id };
  opsPerson = (await mk('staff', 'operations')).actor;
  const parsed = parsePartnerCsv(PARTNERS);
  expect(parsed.problems).toEqual([]);
  await tx((t) => importPartners(t, parsed.rows, 'test'));
});
afterAll(async () => db.end());

const inbound = (m: MailText) => handleInboundMail(db, T, m, { reader: null, now: NOW, mailbox: salesMailbox });
/** What the send route does, minus the network: marks the draft sent with a message id the reply can answer. */
async function markSent(id: string): Promise<string> {
  const mid = `<sent-${id}@noor.test>`;
  const m = await tx(async (t) => (await t.query(`UPDATE job_message SET status = 'sent', sent_at = $2, rfc_message_id = $3, rfc_message_id_hash = $4, approved_by = 'user:test' WHERE id = $1 RETURNING id, job_id, kind, partner_id`, [id, NOW, mid, hashId(mid)])).rows[0]);
  await tx((t) => afterSent(t, salesPerson, { id: m.id, job_id: m.job_id, kind: m.kind }));
  return mid;
}
const reply = (to: string, from: string, subject: string, body: string) => mail({ from, fromName: null, subject: `RE: ${subject}`, body, inReplyTo: [to], references: [to] });

describe('partner database', () => {
  it('imports lanes, merges the same partner, and is safe to run twice', async () => {
    const again = await tx((t) => importPartners(t, parsePartnerCsv(PARTNERS).rows, 'test'));
    expect(again).toMatchObject({ partners_added: 0, lanes_added: 0 });
    expect(await tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM freight_partner`)).rows[0].n)).toBe(5);
  });
  it('matches by country, port and mode; a job with no mode is offered to all modes', async () => {
    const names = async (j: Parameters<typeof matchPartners>[1]) => (await tx((t) => matchPartners(t, j))).map((p) => p.name);
    const base = { origin_country: 'KR', origin_port: 'Busan', destination_country: 'QA', destination_port: 'Hamad', mode: 'LCL' as const };
    expect(await names(base)).toEqual(['Han River', 'Pacific Cargo', 'Seoul Express']);
    expect(await names({ ...base, mode: 'FCL' })).toEqual(['Gulf Only FCL', 'Pacific Cargo']);
    expect(await names({ ...base, origin_port: 'Incheon' })).toEqual(['Pacific Cargo']);
    expect(await names({ ...base, destination_port: null, origin_port: null, mode: null })).toEqual(['Gulf Only FCL', 'Han River', 'Pacific Cargo', 'Seoul Express']);
    expect(await names({ ...base, origin_country: 'IN', origin_port: 'Mundra' })).toEqual(['Wrong Lane']);
    expect(await names({ ...base, origin_country: null as unknown as string })).toEqual([]);
  });
  it('an inactive partner is not asked', async () => {
    await tx((t) => t.query(`UPDATE freight_partner SET active = false WHERE name = 'Seoul Express'`));
    expect((await tx((t) => matchPartners(t, { origin_country: 'KR', origin_port: 'Busan', destination_country: 'QA', destination_port: 'Hamad', mode: 'LCL' }))).map((p) => p.name)).not.toContain('Seoul Express');
    await tx((t) => t.query(`UPDATE freight_partner SET active = true WHERE name = 'Seoul Express'`));
  });
});

describe('the whole Sales flow, from the enquiry email to the hand-off', () => {
  let jobId: string;
  let reference: string;
  const rfq: Record<string, { id: string; mid: string }> = {};

  it('an enquiry email becomes a job and the rate requests are drafted, not sent', async () => {
    const out = await inbound(mail({ subject: 'Rate request Busan to Doha', body: 'Hi, please quote LCL from Busan to Hamad port. Cargo: auto parts, 6.5 cbm, 1,200 kgs. Cargo ready 20th Nov. Needed by 31 Dec. Incoterm FOB. Thanks, Sara' }));
    expect(out).toMatchObject({ kind: 'enquiry', drafted: 3 });
    jobId = (out as { jobId: string }).jobId;
    reference = (out as { reference: string }).reference;
    const job = (await tx((t) => getJob(t, salesPerson, jobId)))!;
    expect(job).toMatchObject({ source: 'email', stage: 'sourcing', current_department: 'sales', origin_country: 'KR', destination_country: 'QA', mode: 'LCL', direction: 'import', ready_date: '2026-11-20', customer_email: 'sara@argus.example' });
    expect(job.rfq_deadline).toBeTruthy();
    const msgs = await tx((t) => jobMessages(t, jobId));
    expect(msgs.map((m) => [m.partner_name, m.status]).sort()).toEqual([['Han River', 'draft'], ['Pacific Cargo', 'draft'], ['Seoul Express', 'draft']]);
    expect(msgs[0]!.subject).toContain(`[${reference}]`);
    expect(msgs[0]!.body).toMatch(/Route: Busan, KR → Hamad, QA/);
    expect(msgs.every((m) => m.sent_at === null)).toBe(true);
    for (const m of msgs) rfq[m.partner_name!] = { id: m.id, mid: '' };
    // The timeline says what the automation did.
    expect(job.events.some((e) => e.actor === 'service:sales-automation' && /Prepared 3 rate requests/.test(e.summary))).toBe(true);
  });

  it('the same email read again makes no second job; running "get quotes" again does not double the drafts', async () => {
    const jobs = (await tx((t) => listJobs(t, salesPerson))).length;
    const dup = mail({ subject: 'Rate request', body: 'please quote LCL from Busan to Hamad port 3 cbm' });
    const first = await inbound(dup);
    const second = await inbound(dup);
    expect(first.kind).toBe('enquiry');
    expect(second.kind).toBe('ignored');
    expect((await tx((t) => listJobs(t, salesPerson))).length).toBe(jobs + 1);
    const again = await tx((t) => startSourcing(t, AUTOMATION, jobId, NOW));
    expect(again).toMatchObject({ drafted: 0, alreadyDrafted: 3 });
  });

  it('a person can fix a draft before it goes; once sent, replies are read from the partners', async () => {
    await tx((t) => editDraft(t, salesPerson, rfq['Han River']!.id, { body: 'Dear Han River, please quote. Thanks.' }));
    expect((await tx((t) => jobMessages(t, jobId))).find((m) => m.partner_name === 'Han River')!.body).toBe('Dear Han River, please quote. Thanks.');
    for (const name of Object.keys(rfq)) rfq[name]!.mid = await markSent(rfq[name]!.id);
    await expect(tx((t) => editDraft(t, salesPerson, rfq['Han River']!.id, { body: 'too late' }))).rejects.toMatchObject({ code: 'conflict' });

    // Han River: $85/cbm. 6.5 cbm = $552.50, sails before the cargo is ready, so it is cheaper but does not fit.
    const a = await inbound(reply(rfq['Han River']!.mid, 'rates@hanriver.example', `[${reference}] Rate request`, 'Our rate is USD 85 per cbm. Transit 26 days. ETD 15 Nov. Valid until 30/11/2026. Carrier: ONE\nDestination charges: USD 100 / shipment'));
    expect(a).toMatchObject({ kind: 'partner_reply', result: 'quote', compared: false });
    // Pacific: $95/cbm = $617.50, fits.
    await inbound(reply(rfq['Pacific Cargo']!.mid, 'quote@pacific.example', `[${reference}] Rate request`, 'Rate USD 95/cbm, transit 28 days, ETD 25 Nov, valid until 15 Dec 2026. Carrier: MSC\nDestination charges: USD 100 / shipment\n\nOn Tue, Noor wrote:\n> please send USD 50 per cbm'));
    const view = (await tx(async (t) => rankFor(t, jobRow((await t.query(`SELECT * FROM job WHERE id = $1`, [jobId])).rows[0]), NOW)));
    expect(view.ranked.map((r) => [r.stored.partner_name, r.converted, r.eligible])).toEqual([['Pacific Cargo', 717.5, true], ['Han River', 652.5, false]] /* FOB: freight + destination (100) */);
    expect(view.ranked[1]!.reasons.join()).toMatch(/before the cargo is ready/);
  });

  it('a reply with no threading headers is still matched by the job reference and the sender', async () => {
    const out = await inbound(mail({ from: 'rates@seoulexp.example', fromName: null, subject: `Re: [${reference}] Rate request`, body: 'Sorry, we have no space on this lane in November.' }));
    expect(out).toMatchObject({ kind: 'partner_reply', result: 'declined', compared: true }); // everyone has now answered, so it compared by itself
    const job = (await tx((t) => getJob(t, salesPerson, jobId)))!;
    expect(job.stage).toBe('compare');
  });

  it('the cheapest option that fits is chosen, with the reasons on the timeline; a person can overrule', async () => {
    const job = (await tx((t) => getJob(t, salesPerson, jobId)))!;
    const text = job.events.map((e) => e.summary).join('\n');
    expect(text).toMatch(/Every partner has answered\. 2 quotes compared\. Cheapest that fits the dates: Pacific Cargo, USD 717\.50, 28 days/);
    expect(text).toMatch(/Seoul Express cannot offer this/);
    const sel = await tx(async (t) => (await t.query(`SELECT p.name, q.status FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.job_id = $1 ORDER BY p.name`, [jobId])).rows);
    expect(sel).toEqual([{ name: 'Han River', status: 'received' }, { name: 'Pacific Cargo', status: 'selected' }]);
  });

  it('nothing is drafted until Sales has confirmed the margin: the company default is only where the field starts', async () => {
    await expect(tx((t) => draftCustomerQuote(t, salesPerson, jobId, { now: NOW }))).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/Confirm the margin for this shipment.*company default is 12%/) });
    expect(await tx((t) => latestCustomerQuote(t, jobId))).toBeNull();
    const v = await tx((t) => salesView(t, salesPerson, jobId, NOW));
    expect(v.margin).toMatchObject({ default_pct: 12, pct: null, confirmed: false });
    await expect(tx((t) => draftCustomerQuote(t, salesPerson, jobId, { marginPct: 100, now: NOW }))).rejects.toMatchObject({ code: 'invalid' });
    await expect(tx((t) => draftCustomerQuote(t, salesPerson, jobId, { marginPct: -1, now: NOW }))).rejects.toMatchObject({ code: 'invalid' });
  });

  it('the customer quotation is cost + margin, valid no longer than the partner’s own rate, and still a draft', async () => {
    const cq = await tx((t) => draftCustomerQuote(t, salesPerson, jobId, { marginPct: 12, now: NOW }));
    expect(cq).toMatchObject({ currency: 'USD', cost_amount: 717.5, margin_pct: 12, sell_amount: 803.6, status: 'draft', valid_until: '2026-11-19', cost_basis: expect.stringMatching(/FOB: freight \+ destination.*freight 617\.5 \+ destination 100 = 717\.5/) }); // the cost follows the compared price (freight + the destination charges the partner quoted)
    const msg = (await tx((t) => jobMessages(t, jobId))).find((m) => m.kind === 'customer_quote')!;
    expect(msg).toMatchObject({ status: 'draft', to_addrs: ['sara@argus.example'] });
    expect(msg.body).toMatch(/Total freight charge: USD 803\.60/);
    expect(msg.body).not.toMatch(/Pacific|617|margin/i); // the customer never sees the partner or our cost
    expect((await tx((t) => getJob(t, salesPerson, jobId)))!.stage).toBe('quote');
    // A revised margin replaces the draft rather than adding a second one.
    const cq2 = await tx((t) => draftCustomerQuote(t, salesPerson, jobId, { marginPct: 20, now: NOW }));
    expect(cq2).toMatchObject({ version: 2, sell_amount: 861, status: 'draft' }); // 717.5 (freight + destination the partner quoted) + 20%
    expect((await tx((t) => jobMessages(t, jobId))).filter((m) => m.kind === 'customer_quote')).toHaveLength(1);
  });

  it('the confirmed margin belongs to the shipment: kept with who and when, told to Accounts, and confirmed again when another quote is chosen', async () => {
    const v = await tx((t) => salesView(t, salesPerson, jobId, NOW));
    expect(v.margin).toMatchObject({ default_pct: 12, pct: 20, confirmed: true, set_by: salesPerson.label });
    const told = await tx((t) => salesMarginFor(t, jobId));
    expect(told).toMatchObject({ pct: 20, default_pct: 12, custom: true, set_by: expect.stringMatching(/^sales person$/i) });
    const ev = (await tx((t) => getJob(t, salesPerson, jobId)))!.events.filter((e) => e.kind === 'margin.confirmed');
    expect(ev.map((e) => e.summary).join('\n')).toMatch(/12% added to cost \(the company default\)[\s\S]*20% added to cost \(company default 12%\)/);
    // Redrafting with the same margin does not repeat the notice.
    await tx((t) => draftCustomerQuote(t, salesPerson, jobId, { now: NOW }));
    expect((await tx((t) => getJob(t, salesPerson, jobId)))!.events.filter((e) => e.kind === 'margin.confirmed')).toHaveLength(2);
    // Another partner quote has another cost: the margin is not carried over silently.
    const other = await tx(async (t) => (await t.query(`SELECT q.id FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.job_id = $1 AND p.name = 'Han River'`, [jobId])).rows[0].id as string);
    const chosen = (await tx((t) => salesView(t, salesPerson, jobId, NOW))).selected_id!;
    await tx((t) => selectQuote(t, salesPerson, jobId, other));
    const after = await tx((t) => salesView(t, salesPerson, jobId, NOW));
    expect(after.margin).toMatchObject({ pct: 20, confirmed: false });
    await expect(tx((t) => draftCustomerQuote(t, salesPerson, jobId, { now: NOW }))).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/Confirm the margin/) });
    // Confirm for this quote, with a note for Accounts; then back to the first quote (confirmed for the OTHER one, so confirm again).
    await tx((t) => draftCustomerQuote(t, salesPerson, jobId, { marginPct: 15, marginNote: 'Repeat customer, keep it tight', now: NOW }));
    expect(await tx((t) => salesMarginFor(t, jobId))).toMatchObject({ pct: 15, custom: true, note: 'Repeat customer, keep it tight' });
    expect(await tx((t) => marginFor(t, jobId))).toBe(15); // what the haulage re-bill adds to a cost on this shipment
    await tx((t) => selectQuote(t, salesPerson, jobId, chosen));
    expect((await tx((t) => salesView(t, salesPerson, jobId, NOW))).margin.confirmed).toBe(false);
    await tx((t) => draftCustomerQuote(t, salesPerson, jobId, { marginPct: 20, now: NOW })); // the state the rest of this flow expects
    expect((await tx((t) => latestCustomerQuote(t, jobId)))).toMatchObject({ margin_pct: 20, sell_amount: 861 });
  });

  it('a question from the customer waits for a person; a clear yes books it', async () => {
    const q = (await tx((t) => jobMessages(t, jobId))).find((m) => m.kind === 'customer_quote')!;
    const mid = await markSent(q.id);
    expect((await tx((t) => getJob(t, salesPerson, jobId)))!.stage).toBe('awaiting');
    const asked = await inbound(reply(mid, 'sara@argus.example', `[${reference}] Quotation`, 'Can you do a better price? Maybe USD 650?'));
    expect(asked).toMatchObject({ kind: 'customer_reply', reply: 'question' });
    expect((await tx((t) => latestCustomerQuote(t, jobId)))!.status).toBe('sent');
    const yes = await inbound(reply(mid, 'sara@argus.example', `[${reference}] Quotation`, 'OK, confirmed. Please book it.\n\n> Total freight charge: USD 741'));
    expect(yes).toMatchObject({ kind: 'customer_reply', reply: 'accepted' });
    expect((await tx((t) => latestCustomerQuote(t, jobId)))!.status).toBe('accepted');
    // the AI decision trail: the mail was read (here by the rules: no model is set up), and the yes it was taken for was applied by the system, which the record says
    const trail = (await tx((t) => t.query(`SELECT subject_type, source, decision, decided_by, output FROM ai_suggestion WHERE kind = 'reply_classification' AND job_id = $1 ORDER BY created_at`, [jobId]))).rows;
    expect(trail.some((r) => r.subject_type === 'mail' && r.source === 'rules')).toBe(true);
    expect(trail.filter((r) => r.subject_type === 'job_reply').map((r) => [r.output.reply, r.decision, r.decided_by])).toEqual([['question', 'overridden', 'system:superseded'], ['accepted', 'accepted', 'system:auto-apply']]);
    const booking = (await tx((t) => jobMessages(t, jobId))).find((m) => m.kind === 'booking_confirmation')!;
    expect(booking).toMatchObject({ status: 'draft', partner_name: 'Pacific Cargo', to_addrs: ['quote@pacific.example'] });
    expect(booking.body).toMatch(/Consignee \/ customer: Sara Khan \(sara@argus\.example\)/);
    expect(booking.body).toMatch(/USD 95 per cbm with MSC/);
    expect(booking.body).toMatch(/6\.5 cbm/);
    // Once accepted the margin is final: Accounts already holds the charges built from it.
    await expect(tx((t) => draftCustomerQuote(t, salesPerson, jobId, { marginPct: 30, now: NOW }))).rejects.toMatchObject({ code: 'conflict', message: expect.stringMatching(/final/) });
    // Accepting twice does not draft twice.
    await inbound(reply(mid, 'sara@argus.example', `[${reference}] Quotation`, 'Confirmed again, thanks'));
    expect((await tx((t) => jobMessages(t, jobId))).filter((m) => m.kind === 'booking_confirmation')).toHaveLength(1);
  });

  it('sending the booking confirmation makes the job "Booking confirmed"; Sales hands it to Operations', async () => {
    const booking = (await tx((t) => jobMessages(t, jobId))).find((m) => m.kind === 'booking_confirmation')!;
    await markSent(booking.id);
    expect((await tx((t) => getJob(t, salesPerson, jobId)))!.stage).toBe('booked');
    const r = await tx((t) => handOff(t, salesPerson, jobId, 'documentation', 'Booked with Pacific Cargo'));
    expect(r.job).toMatchObject({ current_department: 'documentation', stage: 'file_opened', status: 'open' });
    expect(r.shipmentId).toBeTruthy();
    expect((await tx((t) => listJobs(t, opsPerson))).map((j) => j.id)).toContain(jobId);
    // Operations sees its own timeline, not Sales' cost and margin.
    const opsView = (await tx((t) => getJob(t, opsPerson, jobId)))!;
    expect(opsView.events.map((e) => e.summary).join('\n')).not.toMatch(/margin|Pacific Cargo, USD|cost/i);
  });
});

describe('what the automation will not do', () => {
  it('ignores mail that is not an enquiry, not from outsiders, or not in a Sales mailbox', async () => {
    expect((await inbound(mail({ subject: 'Lunch on Friday?', body: 'Are you free?' }))).kind).toBe('ignored');
    expect((await inbound(mail({ from: 'rates@hanriver.example', subject: 'Rates update', body: 'new rates LCL from Busan to Hamad' }))).kind).toBe('ignored'); // a partner's own mail
    expect((await inbound(mail({ from: salesMailbox.address, subject: 'x', body: 'quote LCL from Busan to Hamad' }))).kind).toBe('ignored'); // our own mail
    const other = await tx(async (t) => (await t.query(`SELECT id FROM app_user WHERE department = 'operations' LIMIT 1`)).rows[0].id as string);
    const out = await handleInboundMail(db, T, mail({ subject: 'Rate request', body: 'please quote LCL from Busan to Hamad' }), { reader: null, now: NOW, mailbox: { address: 'ops@noor.test', userId: other } });
    expect(out.kind).toBe('ignored'); // an Operations mailbox does not open Sales jobs
  });

  it('an enquiry on a route no partner covers is still a job, with a clear note and nothing drafted', async () => {
    const out = await inbound(mail({ subject: 'Quote please', body: 'LCL from Shanghai to Jebel Ali, 2 cbm, goods: toys' }));
    expect(out).toMatchObject({ kind: 'enquiry', drafted: 0, note: 'no partner on this route' });
    const job = (await tx((t) => getJob(t, salesPerson, (out as { jobId: string }).jobId)))!;
    expect(job.events.map((e) => e.summary).join()).toMatch(/No freight partner covers/);
  });

  it('an enquiry missing the load type waits for a person instead of guessing', async () => {
    const out = await inbound(mail({ subject: 'Freight enquiry', body: 'We need shipping from Busan to Doha next month. Cargo: spare parts' }));
    expect(out).toMatchObject({ kind: 'enquiry', drafted: 0 });
    const job = (await tx((t) => getJob(t, salesPerson, (out as { jobId: string }).jobId)))!;
    expect(job.stage).toBe('enquiry');
    // Nothing is guessed: the rate requests are held and the customer is asked (FCL or LCL is the one thing that blocks).
    expect(job.events.map((e) => e.summary).join()).toMatch(/Rate requests are held until the route is clear/);
    expect((await tx((t) => jobMessages(t, (out as { jobId: string }).jobId))).find((m) => m.kind === 'enquiry_clarification')!.body).toMatch(/full container \(FCL\) or a part load \(LCL\)/);
  });

  it('cannot compare a job that is not collecting quotes, or send a job to Operations before it is booked', async () => {
    const job = await tx(async (t) => (await t.query(`SELECT id FROM job WHERE stage = 'enquiry' LIMIT 1`)).rows[0].id as string);
    await expect(tx((t) => draftCustomerQuote(t, salesPerson, job))).rejects.toMatchObject({ code: 'invalid' });
    await expect(tx((t) => handOff(t, salesPerson, job, 'documentation'))).rejects.toMatchObject({ code: 'conflict' });
    await expect(tx((t) => selectQuote(t, salesPerson, job, randomUUID()))).rejects.toBeInstanceOf(WorkflowError);
  });
});

describe('deadlines', () => {
  it('when the wait is over, the worker compares what came in and flags who did not reply', async () => {
    const out = await inbound(mail({ subject: 'Rates please', body: 'Hello, quote LCL from Busan to Hamad, 4 cbm, goods: tyres. Ready 25 Nov.' }));
    const id = (out as { jobId: string }).jobId;
    const msgs = await tx((t) => jobMessages(t, id));
    const mids: Record<string, string> = {};
    for (const m of msgs) mids[m.partner_name!] = await markSent(m.id);
    await inbound(reply(mids['Han River']!, 'rates@hanriver.example', 'Rate request', 'Rate: USD 90 per cbm. Transit 25 days. ETD 28 Nov.'));
    expect(await compareDueJobs(db, T, NOW)).not.toContain(id); // the deadline is still ahead
    expect((await tx((t) => getJob(t, salesPerson, id)))!.stage).toBe('sourcing');
    const later = new Date(NOW.getTime() + 49 * 3_600_000);
    expect(await compareDueJobs(db, T, later)).toContain(id);
    const job = (await tx((t) => getJob(t, salesPerson, id)))!;
    expect(job.stage).toBe('compare');
    const text = job.events.map((e) => e.summary).join('\n');
    expect(text).toMatch(/The deadline passed\. 1 quote compared\. Cheapest that fits the dates: Han River, USD 360/);
    expect(text).toMatch(/No reply from Pacific Cargo, Seoul Express/);
    await tx((t) => cancelDraft(t, salesPerson, msgs[0]!.id).catch(() => undefined));
  });

  it('with no usable quote the job waits for a person and says why', async () => {
    const out = await inbound(mail({ subject: 'Rates please', body: 'quote LCL from Busan to Hamad, 1 cbm, goods: books' }));
    const id = (out as { jobId: string }).jobId;
    const r = await tx((t) => closeSourcing(t, salesPerson, id, 'manual', NOW));
    expect(r.best).toBeNull();
    const job = (await tx((t) => getJob(t, salesPerson, id)))!;
    expect(job.events.map((e) => e.summary).join()).toMatch(/No quote has come in/);
    await expect(tx((t) => draftCustomerQuote(t, salesPerson, id))).rejects.toMatchObject({ code: 'invalid' });
  });
});

describe('only Sales sees prices and margins', () => {
  it('the sales tables are not readable by another company', async () => {
    const other = await registerCompany(db, { companyName: 'Rival', country: 'QA', ownerName: 'R', email: `${randomUUID()}@rival.test`, password: 'a-long-password-1' });
    const n = await withTenant(db, other.tenantId, async (t) => {
      const q = async (table: string) => (await t.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n as number;
      return [await q('freight_partner'), await q('partner_lane'), await q('job_message'), await q('partner_quote'), await q('customer_quote'), await q('job')];
    });
    expect(n).toEqual([0, 0, 0, 0, 0, 0]);
  });
  it('setStage still works inside Sales and refuses a step of another department', async () => {
    const out = await inbound(mail({ subject: 'Quote', body: 'LCL from Busan to Hamad 2 cbm goods: pens' }));
    const id = (out as { jobId: string }).jobId;
    await expect(tx((t) => setStage(t, salesPerson, id, 'paid'))).rejects.toMatchObject({ code: 'invalid' });
    expect((await tx((t) => acceptCustomerQuote(t, salesPerson, id, 'person')).catch((e) => e)) instanceof WorkflowError).toBe(true);
  });
});

describe('a partner replies with only a rate sheet', () => {
  it('the price comes from the attachment, is flagged to be checked, and a failing attachment never loses the mail', async () => {
    const out = await inbound(mail({ subject: 'Rates please', body: 'Hello, quote LCL from Busan to Hamad, 5 cbm, goods: fans. Ready 30 Nov.' }));
    const id = (out as { jobId: string }).jobId;
    const msgs = await tx((t) => jobMessages(t, id));
    const mids: Record<string, string> = {};
    for (const m of msgs) mids[m.partner_name!] = await markSent(m.id);
    const sheet = 'HAN RIVER OCEAN RATES\nAll rates in USD\n20GP 1,350\nLCL per cbm 88\nTransit 27 days ETD 5 Dec';
    const r = await inbound({ ...reply(mids['Han River']!, 'rates@hanriver.example', 'Rate request', 'Please see the attached rate sheet.'), attachmentsText: async () => `[rates.pdf]\n${sheet}` });
    expect(r).toMatchObject({ kind: 'partner_reply', result: 'quote' });
    const q = (await tx(async (t) => (await t.query(`SELECT unit_amount, unit, currency, confidence, transit_days, notes FROM partner_quote WHERE job_id = $1`, [id])).rows))[0];
    expect(q).toMatchObject({ unit_amount: 88, unit: 'per_cbm', currency: 'USD', confidence: 'unsure', transit_days: 27 });
    expect(q.notes).toMatch(/check the price against the attachment/);
    // An attachment that cannot be read leaves the mail readable from its body.
    const bad = await inbound({ ...reply(mids['Pacific Cargo']!, 'quote@pacific.example', 'Rate request', 'Our rate is USD 90 per cbm.'), attachmentsText: async () => { throw new Error('corrupt pdf'); } });
    expect(bad).toMatchObject({ kind: 'partner_reply', result: 'quote' });
  });
});

describe('settling partner replies by hand', () => {
  let jobId: string;
  const replies: Array<{ id: string; partner: string }> = [];

  it('stays in "Getting partner quotes" while any reply still needs a person, then compares by itself when the last one is settled', async () => {
    const out = await inbound(mail({ from: 'omar@other.example', fromName: 'Omar', subject: 'Rate request Busan to Doha, second', body: 'Hi, please quote LCL from Busan to Hamad port. Cargo: tiles, 4 cbm, 900 kgs. Cargo ready 25th Nov.' }));
    expect(out).toMatchObject({ kind: 'enquiry', drafted: 3 });
    jobId = (out as { jobId: string }).jobId;
    for (const m of (await tx((t) => jobMessages(t, jobId))).filter((x) => x.kind === 'rfq')) {
      await markSent(m.id);
      // The partner answered with several prices: the request is answered, but nothing was taken and a person must choose.
      const id = await tx(async (t) => {
        await t.query(`UPDATE job_message SET replied_at = now() WHERE id = $1`, [m.id]);
        return (await t.query(
          `INSERT INTO partner_reply (tenant_id, job_id, partner_id, message_id, mail_hash, subject, body, outcome, options)
           SELECT app_current_tenant(), m.job_id, m.partner_id, m.id, $2, 'Re: rates', 'two prices', 'options', '[]'::jsonb FROM job_message m WHERE m.id = $1 RETURNING id`,
          [m.id, randomUUID().replace(/-/g, '').repeat(2)])).rows[0].id as string;
      });
      replies.push({ id, partner: m.partner_name! });
    }
    expect(replies).toHaveLength(3);
    // Everyone has answered, but all three still wait for a person's choice: nothing happens.
    expect(await tx((t) => closeIfAllAnswered(t, jobId, NOW))).toBe(false);
    for (const r of replies.slice(0, 2)) {
      await tx((t) => enterQuoteByHand(t, salesPerson, jobId, r.id, { currency: 'USD', unit_amount: 40 + replies.indexOf(r), unit: 'per_cbm' }));
      expect((await tx((t) => getJob(t, salesPerson, jobId)))!.stage).toBe('sourcing');
    }
    // The last one is settled: the quotes are compared without anyone pressing "compare".
    await tx((t) => enterQuoteByHand(t, salesPerson, jobId, replies[2]!.id, { currency: 'USD', unit_amount: 42, unit: 'per_cbm' }));
    const job = (await tx((t) => getJob(t, salesPerson, jobId)))!;
    expect(job.stage).toBe('compare');
    expect(job.events.some((e) => e.kind === 'sourcing.compared' && /Every partner has answered/.test(e.summary))).toBe(true);
    // Asking again does nothing (the job is no longer collecting).
    expect(await tx((t) => closeIfAllAnswered(t, jobId, NOW))).toBe(false);
  });

  it('a chosen quote can be taken back ("Choose another") until a customer quote is made from it', async () => {
    const ids = await tx(async (t) => (await t.query(`SELECT id FROM partner_quote WHERE job_id = $1 ORDER BY unit_amount`, [jobId])).rows.map((r) => r.id as string));
    expect(ids).toHaveLength(3);
    // Comparing already put the cheapest forward as the chosen one.
    expect((await tx((t) => getJob(t, salesPerson, jobId)))!.selected_quote_id).toBe(ids[0]);
    await tx((t) => deselectQuote(t, salesPerson, jobId));
    expect((await tx((t) => getJob(t, salesPerson, jobId)))).toMatchObject({ stage: 'compare', selected_quote_id: null });
    await expect(tx((t) => deselectQuote(t, salesPerson, jobId))).rejects.toMatchObject({ code: 'conflict', message: expect.stringMatching(/No quote is chosen/) });
    expect(await tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM partner_quote WHERE job_id = $1 AND status = 'selected'`, [jobId])).rows[0].n)).toBe(0);
    // Another can now be chosen, and a customer quote locks the choice.
    await tx((t) => selectQuote(t, salesPerson, jobId, ids[1]!));
    await tx((t) => draftCustomerQuote(t, salesPerson, jobId, { marginPct: 12, now: NOW }));
    await expect(tx((t) => deselectQuote(t, salesPerson, jobId))).rejects.toMatchObject({ code: 'conflict', message: expect.stringMatching(/customer quote has already been made/) });
  });
});
