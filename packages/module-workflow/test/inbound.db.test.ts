import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import {
  acknowledgeLateRequest, draftFeeNotice, updateLateHandling, escalateLateRequests, listLateRequests, resolveLateRequest, afterSent, applyAmendment, cancelJob, closeSourcing, lateAmendmentView, setCutoffs, compareDueJobs, dismissAmendment, handleInboundMail, handOff, hashId, importPartners, jobMessages, jobRow, latestQuotes, listTriage, parsePartnerCsv, pendingAmendment, openQuestions, resolveTriage, resumeJob, setStage, startSourcing,
  type Actor, type InboundOutcome, type MailText,
} from '../src/index.ts';

/**
 * The mail around an enquiry: link to the job it belongs to, classify it (amendment, status question, document submission, cancellation),
 * never guess what is ambiguous, and ask for what is missing.
 */

loadEnv();
let db: Db;
let T: string;
let salesPerson: Actor;
let mailbox: { address: string; userId: string };
const NOW = new Date('2026-11-12T08:00:00Z');
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const mail = (o: Partial<MailText> & { subject: string; body: string }): MailText => ({ messageId: `<${randomUUID()}@customer.test>`, from: 'sara@argus.example', fromName: 'Sara Khan', to: ['sales@noor.test'], date: NOW, inReplyTo: [], references: [], ...o });
const inbound = (m: MailText) => handleInboundMail(db, T, m, { reader: null, now: NOW, mailbox });
const reply = (to: string, subject: string, body: string, from = 'sara@argus.example') => mail({ from, subject: `RE: ${subject}`, body, inReplyTo: [to], references: [to] });

const PARTNERS = `partner,email,kind,country,origin_country,origin_port,destination_country,destination_port,mode
Han River,rates@hanriver.example,overseas_agent,KR,KR,Busan,QA,Hamad,LCL
Pacific Cargo,quote@pacific.example,overseas_agent,KR,KR,,QA,,
Shanghai Line,rates@shanghai.example,shipping_line,CN,CN,,AE,,
`;

beforeAll(async () => {
  await migrate();
  await seedReferenceTables();
  db = createPool();
  T = (await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' })).tenantId;
  const email = `sales.${randomUUID().slice(0, 6)}@noor.test`;
  const id: string = await tx((t) => createUser(t, { email, displayName: 'Sales person', role: 'staff', department: 'sales', password: 'a-long-password-1' }, 'test'));
  salesPerson = { label: `user:${id}`, userId: id, role: 'staff', functions: ['sales'] };
  mailbox = { address: email, userId: id };
  await tx((t) => importPartners(t, parsePartnerCsv(PARTNERS).rows, 'test'));
});
afterAll(async () => db.end());

const job = async (id: string) => tx(async (t) => jobRow((await t.query(`SELECT * FROM job WHERE id = $1`, [id])).rows[0]));
const events = async (id: string, kind?: string) => tx(async (t) => (await t.query(`SELECT kind, summary, department FROM job_event WHERE job_id = $1 ${kind ? `AND kind = '${kind}'` : ''} ORDER BY created_at`, [id])).rows);
const messages = async (id: string, kind: string) => (await tx((t) => jobMessages(t, id))).filter((m) => m.kind === kind);
const jobCount = async () => tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM job`)).rows[0].n);
async function markSent(id: string): Promise<string> {
  const mid = `<sent-${id}@noor.test>`;
  const m = await tx(async (t) => (await t.query(`UPDATE job_message SET status = 'sent', sent_at = $2, rfc_message_id = $3, rfc_message_id_hash = $4, approved_by = 'user:test' WHERE id = $1 RETURNING id, job_id, kind, partner_id`, [id, NOW, mid, hashId(mid)])).rows[0]);
  await tx((t) => afterSent(t, salesPerson, { id: m.id, job_id: m.job_id, kind: m.kind }));
  return mid;
}
const enquired = (o: Extract<InboundOutcome, { kind: 'enquiry' }> | InboundOutcome) => { expect(o.kind).toBe('enquiry'); return o as Extract<InboundOutcome, { kind: 'enquiry' }>; };

/** A clear enquiry, as the customer wrote it, and the job it made. */
async function clearEnquiry(subject: string, body: string, from = 'sara@argus.example') {
  const m = mail({ subject, body, from });
  const out = enquired(await inbound(m));
  return { m, out, id: out.jobId };
}

describe('never guess: what could mean two things is asked', () => {
  let id: string;
  let question: string;

  it('"Doha" could be Doha port or Hamad Port: the port is left blank, the partners are held, and the customer is asked', async () => {
    const { out, id: jid } = await clearEnquiry('Rate request', 'Please quote LCL from Busan to Doha. Cargo: brake pads. Weight 3,200 kg, 7.5 cbm. Cargo ready 26 Nov 2026. Incoterm FOB.');
    id = jid;
    expect(out).toMatchObject({ drafted: 0, asked: true });
    const j = await job(id);
    expect(j).toMatchObject({ origin_country: 'KR', origin_port: 'Busan', destination_country: 'QA', destination_port: null, mode: 'LCL' });
    const [a] = openQuestions(j).ambiguities;
    expect(a).toMatchObject({ field: 'destination_port', said: 'Doha' });
    expect(a!.options.map((o) => o.label).sort()).toEqual(['Doha (QADOH)', 'Hamad (QAHMD)']);
    expect(await messages(id, 'rfq')).toHaveLength(0); // no rate request with a guessed port
    const [q] = await messages(id, 'enquiry_clarification');
    expect(q).toMatchObject({ status: 'draft', to_addrs: ['sara@argus.example'] });
    expect(q!.subject).toMatch(/^\[JOB-\d{4}-\d{4}\] /);
    expect(q!.body).toMatch(/You wrote “Doha” for the port of discharge. Did you mean Doha \(QADOH\), or Hamad \(QAHMD\)\?/);
    expect(q!.body).not.toMatch(/weight|container|Incoterm/i); // only what is unclear is asked: the rest was stated
    expect((await events(id, 'sourcing.held')).length).toBe(1);
    question = await markSent(q!.id);
  });

  it('the customer answers in a line: the choice is applied, and the rate requests start', async () => {
    const out = await inbound(reply(question, 'A few questions', 'Hamad Port please.\n\n> You wrote “Doha”...'));
    expect(out).toMatchObject({ kind: 'answers', set: ['destination_port'], stillOpen: 0 });
    expect((out as { drafted: number }).drafted).toBeGreaterThan(0);
    expect(await job(id)).toMatchObject({ destination_port: 'Hamad', stage: 'sourcing' });
    expect(openQuestions(await job(id)).ambiguities).toEqual([]);
    const rfq = await messages(id, 'rfq');
    expect(rfq.map((m) => m.partner_name).sort()).toEqual(['Han River', 'Pacific Cargo']);
    expect(rfq.every((m) => m.body.includes('Hamad'))).toBe(true);
  });

  it('an answer that does not pick one option does not guess either: the question stays open and is asked again', async () => {
    const { out, id: jid } = await clearEnquiry('Quote please', 'Please quote LCL from Busan to Doha. Cargo: parts. Weight 1,000 kg, 3 cbm. Ready 1 Dec 2026. FOB.');
    const [q] = await messages(jid, 'enquiry_clarification');
    expect(out.asked).toBe(true);
    const mid = await markSent(q!.id);
    const r = await inbound(reply(mid, 'questions', 'Whichever is cheaper, thanks'));
    expect(r).toMatchObject({ kind: 'answers', set: [], stillOpen: 1 });
    expect(await job(jid)).toMatchObject({ destination_port: null, stage: 'enquiry' });
    expect(await messages(jid, 'rfq')).toHaveLength(0);
    expect(await messages(jid, 'enquiry_clarification')).toHaveLength(2); // the first (sent) and a fresh draft
  });

  it('"03/04/2026" and "5 tons" are ASSUMED the Gulf way (day/month, metric), nothing waits, and the reply to the customer states it; their correction is applied', async () => {
    const { out, id: jid } = await clearEnquiry('Enquiry', 'Quote FCL from Busan to Hamad port, 1 x 40HC, cargo: tiles, 5 tons, ready 03/04/2026, FOB.');
    const j = await job(jid);
    expect(j).toMatchObject({ ready_date: '2026-04-03', weight_kg: 5000, container_count: 1 });
    expect(openQuestions(j).ambiguities).toEqual([]); // no question: neither decides the price
    expect(openQuestions(j).assumptions.map((a) => a.field).sort()).toEqual(['ready_date', 'weight_kg']);
    expect(out.drafted).toBeGreaterThan(0); // the partners are asked at once
    const [q] = await messages(jid, 'enquiry_clarification');
    expect(q!.body).toMatch(/we have taken the following as written below\. Please tell us only if it is wrong/);
    expect(q!.body).toMatch(/cargo ready date: 3 April 2026/);
    expect(q!.body).toMatch(/weight: 5,000 kg \(metric tonnes\)/);
    expect(q!.body).not.toMatch(/Did you mean/); // not a question
    const mid = await markSent(q!.id);
    const r = await inbound(reply(mid, 'Re: questions', 'The date is 4 March, sorry.'));
    expect(r).toMatchObject({ kind: 'answers', set: ['ready_date'] });
    expect(await job(jid)).toMatchObject({ ready_date: '2026-03-04', weight_kg: 5000 });
    expect((await events(jid, 'enquiry.answered'))[0]!.summary).toMatch(/ready date corrected from what we had assumed/);
    expect(openQuestions(await job(jid)).assumptions.map((a) => a.field)).toEqual(['weight_kg']); // the weight stays as stated
  });
});

describe('missing details become a one-click reply', () => {
  it('an enquiry that names no origin is kept, held, and the customer is asked; their answer fills it in and starts the rate requests', async () => {
    const { out, id } = await clearEnquiry('Quote needed', 'Hi, please quote 1 x 40HC. Destination Hamad. Cargo: ceramic tiles. Incoterm FOB.');
    expect(out).toMatchObject({ drafted: 0, asked: true });
    expect(await job(id)).toMatchObject({ destination_country: 'QA', origin_country: null, mode: 'FCL' });
    const [q] = await messages(id, 'enquiry_clarification');
    expect(q!.body).toMatch(/1\. Which country and port or city will the cargo ship from\?/);
    expect(q!.body).toMatch(/When will the cargo be ready/);
    const mid = await markSent(q!.id);
    const r = await inbound(reply(mid, 'questions', 'Shipping from Busan, ready 20 Dec 2026.'));
    expect(r).toMatchObject({ kind: 'answers', stillOpen: 0 });
    expect(await job(id)).toMatchObject({ origin_country: 'KR', origin_port: 'Busan', ready_date: '2026-12-20', stage: 'sourcing' });
    expect((await messages(id, 'rfq')).length).toBeGreaterThan(0);
    // The optional details are not nagged for again: the open draft is withdrawn.
    expect((await messages(id, 'enquiry_clarification')).filter((m) => m.status === 'draft')).toHaveLength(0);
  });

  it('a mail that is not about cargo at all makes no job and no questions', async () => {
    const before = await jobCount();
    expect(await inbound(mail({ subject: 'Lunch?', body: 'Are we still on for lunch tomorrow?' }))).toMatchObject({ kind: 'ignored' });
    expect(await inbound(mail({ subject: 'Rates', body: 'Can you send me your rates? Thanks' }))).toMatchObject({ kind: 'ignored' });
    expect(await jobCount()).toBe(before);
  });
});

describe('link to the existing job: an amendment updates it, it never makes a duplicate', () => {
  let id: string; let enquiryId: string; let ref: string;
  const ENQ = 'Please quote LCL from Busan to Hamad port. Cargo: ball bearings. 3,200 kg, 7.5 cbm. Ready 26 Nov 2026. FOB. Booking ref BK778899. Container CSQU3054383.';

  it('the customer’s later mail on the same thread is linked through the conversation, and proposes the change', async () => {
    const c = await clearEnquiry('Rate request Busan-Hamad', ENQ);
    id = c.id; enquiryId = c.m.messageId!;
    ref = (await job(id)).reference;
    const before = await jobCount();
    const out = await inbound(reply(enquiryId, 'Rate request Busan-Hamad', 'Hi, quick change: the weight is now 4,000 kg, not 3,200.'));
    expect(out).toMatchObject({ kind: 'linked', jobId: id, as: 'amendment', detail: 'changes proposed' });
    expect(await jobCount()).toBe(before); // no duplicate
    const p = pendingAmendment(await job(id))!;
    expect(p.changes).toEqual({ weight_kg: { from: 3200, to: 4000 } });
    expect((await job(id)).weight_kg).toBe(3200); // nothing changed yet
    expect((await events(id, 'amendment.proposed'))[0]!.summary).toMatch(/weight: 3,200 kg → 4,000 kg/);
  });

  it('applying it is one click, and the requests the partners priced are REVISED: old quote set aside, old request superseded, new drafts sent out for review', async () => {
    const rfq = await messages(id, 'rfq');
    const mids: Record<string, string> = {};
    for (const m of rfq) mids[m.partner_name!] = await markSent(m.id);
    await inbound(reply(mids['Han River']!, 'Rate request', 'Rate: USD 90 per cbm. Transit 25 days. ETD 28 Nov.', 'rates@hanriver.example'));
    expect((await tx((t) => latestQuotes(t, id))).map((q) => q.partner_name)).toEqual(['Han River']);
    const j = await tx((t) => applyAmendment(t, salesPerson, id));
    expect(j.weight_kg).toBe(4000);
    expect(pendingAmendment(j)).toBeNull();
    // The price Han River gave was for 3,200 kg: it no longer takes part in any comparison.
    expect(await tx((t) => latestQuotes(t, id))).toEqual([]);
    expect(await tx(async (t) => (await t.query(`SELECT status, stale_reason FROM partner_quote WHERE job_id = $1`, [id])).rows)).toEqual([{ status: 'stale', stale_reason: expect.stringMatching(/weight changed/) }]);
    const all = await tx((t) => jobMessages(t, id));
    expect(all.filter((m) => m.kind === 'rfq' && m.status === 'superseded')).toHaveLength(2);
    const revised = all.filter((m) => m.kind === 'rfq' && m.status === 'draft');
    expect(revised.map((m) => m.partner_name).sort()).toEqual(['Han River', 'Pacific Cargo']);
    expect(revised.every((m) => /REVISED rate request/.test(m.subject) && /details of this shipment have CHANGED/.test(m.body) && m.body.includes('4,000 kg'))).toBe(true);
    expect((await events(id, 'sourcing.revised'))[0]!.summary).toMatch(/1 quote received on the old details was set aside.*2 revised requests drafted/);
    expect((await job(id)).stage).toBe('sourcing');
    // A partner who answers the OLD request later is not used either.
    const late = await inbound(reply(mids['Pacific Cargo']!, 'Rate request', 'Rate: USD 80 per cbm. Transit 20 days.', 'quote@pacific.example'));
    expect(late).toMatchObject({ kind: 'partner_reply', result: 'stale' });
    expect(await tx((t) => latestQuotes(t, id))).toEqual([]);
    // Comparing now finds nothing to compare: the only quote on record is stale.
    expect((await tx((t) => closeSourcing(t, salesPerson, id, 'manual', NOW))).received).toBe(0);
  });

  it('a mail with no thread, found by the customer’s own container number, is linked too (and can be dismissed)', async () => {
    const before = await jobCount();
    const out = await inbound(mail({ subject: 'Container CSQU305438-3', body: 'Hello, for container CSQU3054383 please change the destination to Jebel Ali instead.' }));
    expect(out).toMatchObject({ kind: 'linked', jobId: id, as: 'amendment' });
    expect(await jobCount()).toBe(before);
    expect(pendingAmendment(await job(id))!.changes).toMatchObject({ destination_country: { from: 'QA', to: 'AE' } });
    await tx((t) => dismissAmendment(t, salesPerson, id));
    expect(pendingAmendment(await job(id))).toBeNull();
    expect((await job(id)).destination_country).toBe('QA');
  });

  it('by booking number, and by our own job reference in the subject', async () => {
    expect(await inbound(mail({ subject: 'Booking BK778899', body: 'Where is my cargo? Any update?' }))).toMatchObject({ kind: 'linked', jobId: id, as: 'status_question' });
    expect(await inbound(mail({ subject: `${ref} cargo is ready earlier`, body: 'Cargo is ready on 20 Nov 2026 now.' }))).toMatchObject({ kind: 'linked', jobId: id, as: 'amendment' });
  });

  it('a typo in a container number does not link (the check digit catches it)', async () => {
    const before = await jobCount();
    const out = await inbound(mail({ subject: 'Container CSQU3054384', body: 'Please change the weight for container CSQU3054384 to 5,000 kg.' }));
    expect(out.kind).toBe('ignored');
    expect(await jobCount()).toBe(before);
  });

  it('the same mail read twice is processed once', async () => {
    const m = reply(enquiryId, 'x', 'Where is the shipment? Any update?');
    const n = (await events(id)).length;
    expect(await inbound(m)).toMatchObject({ kind: 'linked', as: 'status_question' });
    const after = (await events(id)).length;
    expect(after).toBeGreaterThan(n);
    expect(await inbound(m)).toMatchObject({ kind: 'ignored' });
    expect((await events(id)).length).toBe(after);
  });
});

describe('what kind of mail it is', () => {
  let id: string; let enquiryId: string;
  beforeAll(async () => {
    const c = await clearEnquiry('FCL Shanghai to Jebel Ali', 'Please quote FCL from Shanghai to Jebel Ali, 2 x 40HC, cargo: furniture, ready 10 Dec 2026, FOB.', 'buyer@gulfhome.example');
    id = c.id; enquiryId = c.m.messageId!;
  });
  const from = (body: string, o: Partial<MailText> = {}) => ({ ...reply(enquiryId, 'FCL Shanghai to Jebel Ali', body, 'buyer@gulfhome.example'), ...o });

  it('a status question gets a drafted answer in the customer’s words, once', async () => {
    expect(await inbound(from('Hi, any update on this? When will it sail?'))).toMatchObject({ kind: 'linked', as: 'status_question' });
    const [s] = await messages(id, 'status_update');
    expect(s).toMatchObject({ status: 'draft', to_addrs: ['buyer@gulfhome.example'] });
    expect(s!.body).toMatch(/Where it stands: We have asked our partners for rates/);
    expect(s!.body).not.toMatch(/Hand the job|department/i); // our internal words stay inside
    await inbound(from('Hello again, any news?'));
    expect(await messages(id, 'status_update')).toHaveLength(1);
  });

  it('documents attached are noted against the job and are not an enquiry', async () => {
    const before = await jobCount();
    const out = await inbound(from('Please find the commercial invoice and packing list attached.', { attachmentNames: ['INV-2231.pdf', 'PL-2231.pdf', 'image001.png'] }));
    expect(out).toMatchObject({ kind: 'linked', as: 'document_submission' });
    expect(await jobCount()).toBe(before);
    expect((await events(id, 'customer.documents'))[0]!.summary).toMatch(/2 documents \(INV-2231.pdf, PL-2231.pdf\)/); // the signature image is not a document
  });

  it('a cancellation is surfaced, never acted on, but it PAUSES the job: drafts withdrawn, no timer, no partner chasing; a person resumes or confirms', async () => {
    const [rfq] = await messages(id, 'rfq');
    expect(rfq!.status).toBe('draft'); // the partners were about to be asked
    expect(await inbound(from('Sorry, we need to cancel this shipment, the order was called off.'))).toMatchObject({ kind: 'linked', as: 'cancellation' });
    expect(await job(id)).toMatchObject({ status: 'open' }); // never cancelled by a mail
    expect((await job(id)).details).toMatchObject({ paused: { reason: 'cancel_requested', from: 'buyer@gulfhome.example' } });
    expect(await messages(id, 'rfq')).toHaveLength(0); // the drafts were withdrawn: nothing is waiting to go to the partners
    expect((await events(id, 'job.paused'))[0]!.summary).toMatch(/PAUSED/);
    await expect(tx((t) => startSourcing(t, salesPerson, id, NOW))).rejects.toMatchObject({ code: 'conflict', message: expect.stringMatching(/asked to cancel/) });
    expect(await compareDueJobs(db, T, new Date('2027-06-01T00:00:00Z'))).not.toContain(id);
    // They did not mean it: resume, and the partners can be asked again.
    await tx((t) => resumeJob(t, salesPerson, id));
    expect((await job(id)).details).not.toHaveProperty('paused');
    expect((await tx((t) => startSourcing(t, salesPerson, id, NOW))).drafted).toBeGreaterThan(0);
    // Then they do cancel: a person confirms, and who still holds a request is listed.
    await inbound(from('Actually please cancel it for good.'));
    const done = await tx((t) => cancelJob(t, salesPerson, id, 'Order cancelled by the buyer'));
    expect(done.stillOut).toEqual([]);
    expect(await job(id)).toMatchObject({ status: 'cancelled' });
    expect((await events(id, 'job.cancelled')).length).toBe(1);
  });

  it('a colleague at the customer’s company may amend; a stranger quoting the job is shown to a person and changes nothing', async () => {
    const ref = (await job(id)).reference;
    const colleague = await inbound(mail({ from: 'ali@gulfhome.example', subject: `${ref} update`, body: 'Please change the container count to 3 x 40HC.' }));
    expect(colleague).toMatchObject({ kind: 'linked', as: 'amendment' });
    expect(pendingAmendment(await job(id))!.changes).toMatchObject({ container_count: { from: 2, to: 3 } });
    const stranger = await inbound(mail({ from: 'someone@other-company.example', subject: `${ref} please change`, body: 'Change the destination to Hamad.' }));
    expect(stranger).toMatchObject({ kind: 'linked', as: 'needs_review' });
    expect((await events(id, 'inbound.needs_review'))[0]!.summary).toMatch(/someone@other-company.example is not the customer on file/);
    expect(pendingAmendment(await job(id))!.changes).not.toHaveProperty('destination_country'); // untouched by the stranger
    // A free-mail address is never "the same company" as another free-mail address.
    const free = await inbound(mail({ from: 'random@gmail.com', subject: `${ref} hello`, body: 'Please change the weight to 9,999 kg.' }));
    expect(free).toMatchObject({ kind: 'linked', as: 'needs_review' });
  });

  it('a mail naming two different jobs is not guessed between', async () => {
    const a = await clearEnquiry('Enq A', 'Please quote LCL from Busan to Hamad port. Cargo: A. 100 kg, 1 cbm. Ready 5 Dec 2026. FOB.', 'two@both.example');
    const b = await clearEnquiry('Enq B', 'Please quote LCL from Shanghai to Jebel Ali. Cargo: B. 100 kg, 1 cbm. Ready 6 Dec 2026. FOB.', 'two@both.example');
    const [ra, rb] = [(await job(a.id)).reference, (await job(b.id)).reference];
    const out = await inbound(mail({ from: 'two@both.example', subject: 'Both', body: `About ${ra} and ${rb}: please change the weight to 200 kg.` }));
    expect(out).toMatchObject({ kind: 'linked', as: 'needs_review' });
    expect((await events(a.id, 'inbound.needs_review')).length).toBe(1);
    expect((await events(b.id, 'inbound.needs_review')).length).toBe(1);
    expect(pendingAmendment(await job(a.id))).toBeNull();
  });
});

describe('the same customer writing the same enquiry again', () => {
  it('is kept (an enquiry is never lost) but the partners are not asked twice', async () => {
    const text = 'Please quote LCL from Busan to Hamad port. Cargo: dup parts. 500 kg, 2 cbm. Ready 9 Dec 2026. FOB.';
    const first = await clearEnquiry('Duplicate test', text, 'dup@customer.example');
    expect((await messages(first.id, 'rfq')).length).toBeGreaterThan(0);
    const second = enquired(await inbound(mail({ subject: 'Duplicate test (resent)', body: text, from: 'dup@customer.example' })));
    expect(second).toMatchObject({ drafted: 0, duplicateOf: (await job(first.id)).reference });
    expect(await messages(second.jobId, 'rfq')).toHaveLength(0);
    expect((await events(second.jobId, 'enquiry.possible_duplicate'))[0]!.summary).toMatch(/Rate requests are held so partners are not asked twice/);
    expect((await events(first.id, 'enquiry.possible_duplicate')).length).toBe(1);
  });
});

describe('one mail, several intents', () => {
  it('"change the weight … and can we still make Thursday?" is both: the change is proposed AND a status reply is drafted', async () => {
    const c = await clearEnquiry('Multi intent', 'Please quote LCL from Busan to Hamad port. Cargo: gears. 800 kg, 2 cbm. Ready 14 Dec 2026. FOB.', 'multi@twoask.example');
    const out = await inbound(reply(c.m.messageId!, 'Multi intent', 'Please change the weight to 1,100 kg. Can we still make the Thursday sailing?', 'multi@twoask.example'));
    expect(out).toMatchObject({ kind: 'linked', as: 'amendment', also: ['status_question'] });
    expect(pendingAmendment(await job(c.id))!.changes).toEqual({ weight_kg: { from: 800, to: 1100 } });
    expect(await messages(c.id, 'status_update')).toHaveLength(1);
    expect((await events(c.id, 'customer.status_question'))[0]!.summary).toMatch(/and asks for a change, shown above/);
  });
  it('an amendment with a file attached is an amendment AND a document submission', async () => {
    const c = await clearEnquiry('Multi docs', 'Please quote LCL from Busan to Hamad port. Cargo: valves. 600 kg, 2 cbm. Ready 15 Dec 2026. FOB.', 'multi2@twoask.example');
    const out = await inbound({ ...reply(c.m.messageId!, 'Multi docs', 'The weight has changed to 650 kg, updated packing list attached.', 'multi2@twoask.example'), attachmentNames: ['PL-updated.pdf'] });
    expect(out).toMatchObject({ as: 'amendment', also: ['document_submission'] });
    expect((await events(c.id, 'customer.documents')).length).toBe(1);
    expect(pendingAmendment(await job(c.id))).not.toBeNull();
  });
});

describe('a new shipment on an old thread is a new job, not an amendment', () => {
  const who = 'repeat@oldthread.example';
  it('a closed job’s thread: the customer writes a whole new enquiry on it', async () => {
    const first = await clearEnquiry('Shipment one', 'Please quote LCL from Busan to Hamad port. Cargo: fans. 400 kg, 2 cbm. Ready 2 Dec 2026. FOB.', who);
    await tx((t) => cancelJob(t, salesPerson, first.id, 'test'));
    const before = await jobCount();
    const out = await inbound(reply(first.m.messageId!, 'Shipment one', 'Hi again, new order: please quote LCL from Shanghai to Jebel Ali, 5 cbm. Cargo: toys. Ready 20 Jan 2027. FOB.', who));
    expect(out).toMatchObject({ kind: 'linked', as: 'other', detail: expect.stringMatching(/new job JOB-\d{4}-\d{4} opened/) });
    expect(await jobCount()).toBe(before + 1);
    const created = await tx(async (t) => jobRow((await t.query(`SELECT * FROM job ORDER BY created_at DESC LIMIT 1`)).rows[0]));
    expect(created).toMatchObject({ origin_country: 'CN', destination_country: 'AE', commodity: 'toys' }); // the route of the NEW text, not the old thread's subject
    expect(created.details).toMatchObject({ related_job: (await job(first.id)).reference });
    expect(await job(first.id)).toMatchObject({ status: 'cancelled', origin_country: 'KR' }); // untouched
    expect(pendingAmendment(await job(first.id))).toBeNull();
    expect((await events(first.id, 'enquiry.on_old_thread')).length).toBe(1);
  });
  it('the next mail on that thread belongs to the NEW job (the nearest parent we linked), not the old one', async () => {
    const first = await clearEnquiry('Shipment A', 'Please quote LCL from Busan to Hamad port. Cargo: lamps. 300 kg, 2 cbm. Ready 3 Dec 2026. FOB.', 'thread@oldthread.example');
    await tx((t) => cancelJob(t, salesPerson, first.id, 'test'));
    const newMail = reply(first.m.messageId!, 'Shipment A', 'New order: please quote LCL from Shanghai to Jebel Ali, 4 cbm. Cargo: rugs. Ready 25 Jan 2027. FOB.', 'thread@oldthread.example');
    await inbound(newMail);
    const second = await tx(async (t) => jobRow((await t.query(`SELECT * FROM job WHERE commodity = 'rugs'`)).rows[0]));
    const follow = await inbound({ ...reply(newMail.messageId!, 'Shipment A', 'Please change the volume to 6 cbm.', 'thread@oldthread.example'), references: [first.m.messageId!, newMail.messageId!] });
    expect(follow).toMatchObject({ kind: 'linked', jobId: second.id, as: 'amendment' });
    expect(pendingAmendment(await job(first.id))).toBeNull();
  });
  it('the same route restated on an OPEN job is an amendment, a different route is a new shipment', async () => {
    const c = await clearEnquiry('Open job', 'Please quote LCL from Busan to Hamad port. Cargo: chairs. 500 kg, 2 cbm. Ready 6 Dec 2026. FOB.', 'open@oldthread.example');
    const before = await jobCount();
    const same = await inbound(reply(c.m.messageId!, 'Open job', 'Sorry, to be clear: please quote LCL from Busan to Hamad port, now 700 kg.', 'open@oldthread.example'));
    expect(same).toMatchObject({ as: 'amendment' });
    expect(await jobCount()).toBe(before);
    const other = await inbound(reply(c.m.messageId!, 'Open job', 'Also, a second order: please quote LCL from Mundra to Hamad port, 3 cbm. Cargo: tables. Ready 9 Jan 2027. FOB.', 'open@oldthread.example'));
    expect(other).toMatchObject({ kind: 'linked', detail: expect.stringMatching(/new job/) });
    expect(await jobCount()).toBe(before + 1);
  });
});

describe('quoted history is not read as new', () => {
  it('a status question that quotes the old values proposes no change; old numbers in the quote link nothing', async () => {
    const c = await clearEnquiry('Quoted', 'Please quote LCL from Busan to Hamad port. Cargo: pumps. 800 kg, 2 cbm. Ready 7 Dec 2026. FOB. Container TEMU6543210.', 'quote@history.example');
    const body = `Any update on this?\n\nRegards,\nSara\n\nOn Mon, 9 Nov 2026 at 10:15, Noor Freight <sales@noor.test> wrote:\n> Weight 9,999 kg, 20 cbm, cargo: rubies, from Mundra to Jebel Ali`;
    const out = await inbound(reply(c.m.messageId!, 'Quoted', body, 'quote@history.example'));
    expect(out).toMatchObject({ kind: 'linked', as: 'status_question' });
    expect(pendingAmendment(await job(c.id))).toBeNull();
    // A mail with no thread whose ONLY mention of an existing job is inside the quoted part does not link to it (and is no enquiry).
    const ref = (await job(c.id)).reference;
    const before = await jobCount();
    const stray = await inbound(mail({ from: 'quote@history.example', subject: 'Thanks', body: `Thanks, noted.\n\n> [${ref}] container TEMU6543210\n> please change the weight` }));
    expect(stray.kind).toBe('ignored');
    expect(await jobCount()).toBe(before);
  });
});

describe('who a mail comes from', () => {
  it('a mail whose sender authentication failed, or whose Reply-To is another address, is shown to a person and changes nothing', async () => {
    const c = await clearEnquiry('Spoof', 'Please quote LCL from Busan to Hamad port. Cargo: motors. 800 kg, 2 cbm. Ready 8 Dec 2026. FOB.', 'real@spoofed.example');
    for (const note of ['its SPF / DKIM / DMARC check failed', 'its Reply-To (attacker@evil.example) is a different address from the sender (real@spoofed.example)']) {
      const out = await inbound({ ...reply(c.m.messageId!, 'Spoof', 'Please change the weight to 90,000 kg and send the rates to me.', 'real@spoofed.example'), senderUnverified: true, senderNote: note });
      expect(out).toMatchObject({ kind: 'linked', as: 'needs_review' });
    }
    expect(pendingAmendment(await job(c.id))).toBeNull();
    expect((await events(c.id, 'inbound.needs_review'))[0]!.summary).toMatch(/the sender could not be verified: its SPF/);
  });
  it('a NEW enquiry from an unverified sender is still kept, with a warning to check the sender before sending anything', async () => {
    const out = await inbound({ ...mail({ subject: 'Rates', body: 'Please quote LCL from Busan to Hamad port. Cargo: coils. 100 kg, 1 cbm. Ready 9 Dec 2026. FOB.', from: 'who@unverified.example' }), senderUnverified: true, senderNote: 'its Reply-To (x@y.example) is a different address from the sender (who@unverified.example)' });
    expect(out.kind).toBe('enquiry');
    expect((await events((out as { jobId: string }).jobId, 'inbound.sender_unverified'))[0]!.summary).toMatch(/Check the sender before you send anything/);
  });
  it('on a free-mail address only the exact address is the customer, however many people use the same provider', async () => {
    const c = await clearEnquiry('Freemail', 'Please quote LCL from Busan to Hamad port. Cargo: bolts. 100 kg, 1 cbm. Ready 10 Dec 2026. FOB.', 'sara.k@hotmail.com');
    const out = await inbound(reply(c.m.messageId!, 'Freemail', 'Please change the weight to 5 tons.', 'someone.else@hotmail.com'));
    expect(out).toMatchObject({ as: 'needs_review' });
    expect(pendingAmendment(await job(c.id))).toBeNull();
  });
  it('a booking number has no check digit: another customer quoting it (a typo, or a guess) reaches a person, never the job', async () => {
    const c = await clearEnquiry('Booking holder', 'Please quote LCL from Busan to Hamad port. Cargo: nuts. 100 kg, 1 cbm. Ready 11 Dec 2026. FOB. Booking ref BK445566.', 'holder@booking.example');
    const out = await inbound(mail({ from: 'other@another-customer.example', subject: 'Booking BK445566', body: 'Please change the weight to 9,000 kg.' }));
    expect(out).toMatchObject({ kind: 'linked', jobId: c.id, as: 'needs_review' });
    expect(pendingAmendment(await job(c.id))).toBeNull();
    // The true customer quoting it is linked, with the caution that this number cannot be verified.
    const real = await inbound(mail({ from: 'holder@booking.example', subject: 'Booking BK445566', body: 'Please change the weight to 120 kg.' }));
    expect(real).toMatchObject({ as: 'amendment' });
    expect((await events(c.id, 'amendment.proposed'))[0]!.summary).toMatch(/Linked by booking number BK445566, which has no check digit/);
  });
  it('a shipper-owned container with a non-standard prefix links once we hold the number (no check digit required)', async () => {
    const c = await clearEnquiry('Own box', 'Please quote FCL from Busan to Hamad port, 1 x 40HC, cargo: pipes, ready 12 Dec 2026, FOB. Our box ABCD1234567.', 'own@box.example');
    const out = await inbound(mail({ from: 'own@box.example', subject: 'About box ABCD1234567', body: 'Where is it? Any update?' }));
    expect(out).toMatchObject({ jobId: c.id, as: 'status_question' });
  });
});

describe('a regular shipper is not a duplicate', () => {
  it('the same lane, cargo and size every week, with another ready date, is a new job and the partners are asked', async () => {
    const week = (date: string) => `Please quote LCL from Busan to Hamad port. Cargo: weekly spare parts. 1,000 kg, 3 cbm. Ready ${date}. FOB.`;
    await clearEnquiry('Weekly 1', week('1 Dec 2026'), 'regular@weekly.example');
    const second = enquired(await inbound(mail({ subject: 'Weekly 2', body: week('8 Dec 2026'), from: 'regular@weekly.example' })));
    expect(second.duplicateOf).toBeUndefined();
    expect(second.drafted).toBeGreaterThan(0);
    // The same ready date: the same shipment sent again.
    const again = enquired(await inbound(mail({ subject: 'Weekly 2 again', body: week('8 Dec 2026'), from: 'regular@weekly.example' })));
    expect(again).toMatchObject({ drafted: 0, duplicateOf: expect.stringMatching(/^JOB-/) });
    expect((await events(again.jobId, 'enquiry.possible_duplicate'))[0]!.summary).toMatch(/goods, ready date, size/);
  });
  it('a different customer reference means a different shipment even when everything else is the same', async () => {
    const t = (ref: string) => `Please quote LCL from Busan to Hamad port. Cargo: refs parts. 1,000 kg, 3 cbm. Ready 20 Dec 2026. FOB. Our ref ${ref}.`;
    await clearEnquiry('Ref 1', t('PO-1001'), 'refs@weekly.example');
    expect(enquired(await inbound(mail({ subject: 'Ref 2', body: t('PO-1002'), from: 'refs@weekly.example' }))).duplicateOf).toBeUndefined();
    expect(enquired(await inbound(mail({ subject: 'Ref 2 again', body: t('PO-1002'), from: 'refs@weekly.example' }))).duplicateOf).toMatch(/^JOB-/);
  });
});

describe('real-mailbox shapes', () => {
  it('a mail that only COPIES our mailbox is not made a job; if it reads like an enquiry a person decides, if not it is noise with the reason; one sent to a shared alias that delivers here is an enquiry', async () => {
    const body = 'Please quote LCL from Busan to Hamad port. Cargo: cc test. 100 kg, 1 cbm. Ready 13 Dec 2026. FOB.';
    expect(await inbound(mail({ subject: 'CC only', body, from: 'cc@shape.example', to: ['someone.else@noor.test'], cc: [mailbox.address] }))).toMatchObject({ kind: 'triage', why: expect.stringMatching(/only copied \(Cc\).*reads like an enquiry/) });
    expect(await inbound(mail({ subject: 'Lunch', body: 'See you all on Thursday, thanks.', from: 'cc2@shape.example', to: ['someone.else@noor.test'], cc: [mailbox.address] }))).toMatchObject({ kind: 'ignored', reason: expect.stringMatching(/only copied \(Cc\)/) });
    expect((await inbound(mail({ subject: 'Alias', body: body.replace('cc test', 'alias test'), from: 'alias@shape.example', to: ['sales@noor.test'] }))).kind).toBe('enquiry');
  });
  it('an attachment-only mail on the thread is a document submission, not an enquiry or a change', async () => {
    const c = await clearEnquiry('Attach only', 'Please quote LCL from Busan to Hamad port. Cargo: files. 100 kg, 1 cbm. Ready 14 Dec 2026. FOB.', 'attach@shape.example');
    const before = await jobCount();
    const out = await inbound({ ...reply(c.m.messageId!, 'Attach only', '', 'attach@shape.example'), attachmentNames: ['BL-draft.pdf', 'INV-1.pdf'] });
    expect(out).toMatchObject({ kind: 'linked', as: 'document_submission' });
    expect(await jobCount()).toBe(before);
    expect(pendingAmendment(await job(c.id))).toBeNull();
  });
  it('Arabic with no model: the rules see that it is a change but cannot read the value, so a person reads it; nothing is changed or invented', async () => {
    const c = await clearEnquiry('Arabic', 'Please quote LCL from Busan to Hamad port. Cargo: carpets. 100 kg, 1 cbm. Ready 15 Dec 2026. FOB.', 'ar@shape.example');
    const before = await jobCount();
    const out = await inbound(reply(c.m.messageId!, 'Arabic', 'مرحباً، نود تغيير الوزن إلى 500 كيلوغرام. شكراً.', 'ar@shape.example'));
    // The rules know "change" in Arabic, so it is an amendment, but without a model they cannot read the new value: it says so and a person reads it.
    expect(out).toMatchObject({ kind: 'linked', as: 'amendment', detail: 'nothing differs' });
    expect((await events(c.id, 'amendment.no_change'))[0]!.summary).toMatch(/nothing in it differs.*Please read their email/);
    expect(pendingAmendment(await job(c.id))).toBeNull();
    expect(await jobCount()).toBe(before);
  });
  it('a customer forwarding an enquiry keeps its content (a forward is not quoted history)', async () => {
    const out = await inbound(mail({ subject: 'Fwd: need rates', from: 'fwd@shape.example', body: 'Please see below.\n\n---------- Forwarded message ---------\nFrom: buyer@x.example\nPlease quote LCL from Busan to Hamad port. Cargo: forwarded goods. 200 kg, 1 cbm. Ready 16 Dec 2026. FOB.' }));
    expect(out.kind).toBe('enquiry');
  });
});

describe('forwards from our own staff are the customer’s mail, never silently dropped', () => {
  let colleague: string;
  beforeAll(async () => {
    colleague = `colleague.${randomUUID().slice(0, 6)}@noor.test`;
    await tx((t) => createUser(t, { email: colleague, displayName: 'Colleague', role: 'staff', department: 'sales', password: 'a-long-password-1' }, 'test'));
  });
  const ENQ = (cargo: string) => `Please quote LCL from Busan to Hamad port. Cargo: ${cargo}. 500 kg, 2 cbm. Ready 18 Jan 2027. FOB.`;
  const gmail = (cargo: string, who = 'Nadia Ali <nadia@forwarded-customer.example>') => `FYI, can you handle?\n\n---------- Forwarded message ---------\nFrom: ${who}\nDate: Mon, 9 Nov 2026 at 10:15\nSubject: Rates please\nTo: Sam <sam@noor.test>\n\n${ENQ(cargo)}`;

  it('a Gmail-style forward: the job is the ORIGINAL customer’s, with a warning to check the address', async () => {
    const out = enquired(await inbound(mail({ from: colleague, subject: 'Fwd: Rates please', body: gmail('forwarded gears'), to: [mailbox.address] })));
    const j = await job(out.jobId);
    expect(j).toMatchObject({ customer_email: 'nadia@forwarded-customer.example', customer_name: 'Nadia Ali', origin_country: 'KR', commodity: 'forwarded gears' });
    expect(j.details).toMatchObject({ forwarded_by: colleague });
    expect((await events(out.jobId, 'inbound.forwarded'))[0]!.summary).toMatch(/nadia@forwarded-customer.example.*check the address before you send/);
    expect(out.drafted).toBeGreaterThan(0);
  });
  it('an Outlook-style forward (a header block, no separator line)', async () => {
    const body = `See below.\n\nFrom: Omar Said <omar@outlookcustomer.example>\nSent: Monday, 9 November 2026 10:15\nTo: Sam\nSubject: Quote\n\n${ENQ('outlook valves')}`;
    const out = enquired(await inbound(mail({ from: colleague, subject: 'FW: Quote', body, to: [mailbox.address] })));
    expect(await job(out.jobId)).toMatchObject({ customer_email: 'omar@outlookcustomer.example', commodity: 'outlook valves' });
  });
  it('a pasted WhatsApp message (no header block): the job is made, the customer is unknown and says so', async () => {
    const out = enquired(await inbound(mail({ from: colleague, subject: 'Fwd: whatsapp enquiry', body: `Customer asked on WhatsApp: ${ENQ('whatsapp pipes')}`, to: [mailbox.address] })));
    const j = await job(out.jobId);
    expect(j.customer_email).toBeNull();
    expect((await events(out.jobId, 'inbound.forwarded'))[0]!.summary).toMatch(/address not found in the forward/);
  });
  it('a salesperson forwarding to their OWN inbox is not "our own mail"', async () => {
    const out = await inbound(mail({ from: mailbox.address, to: [mailbox.address], subject: 'Fwd: self forward', body: gmail('self forwarded coils', 'Lina <lina@self-customer.example>') }));
    expect(out.kind).toBe('enquiry');
  });
  it('a forward that cannot be read as an enquiry lands in front of a person, not nowhere', async () => {
    const out = await inbound(mail({ from: colleague, subject: 'Fwd: ???', body: 'Can you look at this?\n\n---------- Forwarded message ---------\nFrom: Zed <zed@x.example>\nSubject: hi\n\nSee my last mail.', to: [mailbox.address] }));
    expect(out).toMatchObject({ kind: 'triage', why: expect.stringMatching(/Forwarded by .*could not be read as an enquiry/) });
    const row = await tx(async (t) => (await t.query(`SELECT kind, status, from_addr FROM inbound_triage WHERE id = $1`, [(out as { triageId: string }).triageId])).rows[0]);
    expect(row).toMatchObject({ kind: 'forwarded', status: 'open', from_addr: 'zed@x.example' });
  });
  it('our own sent mail, a partner’s mail and a colleague’s plain internal mail are still not enquiries', async () => {
    expect((await inbound(mail({ from: mailbox.address, to: ['rates@hanriver.example'], subject: '[JOB-2026-0001] Rate request', body: ENQ('own rfq') }))).kind).toBe('ignored');
    expect((await inbound(mail({ from: 'rates@hanriver.example', subject: 'Rates update', body: ENQ('partner') }))).kind).toBe('ignored');
    // A colleague's plain mail is not read as an enquiry, but it is not dropped either: a person dismisses or uses it. Only automatic mail is noise.
    expect(await inbound(mail({ from: colleague, subject: 'Lunch', body: 'Are we still on for the meeting? ' + ENQ('internal chatter') }))).toMatchObject({ kind: 'triage', why: expect.stringMatching(/colleague/) });
    expect(await inbound(mail({ from: colleague, subject: 'Out of office', body: 'I am out of office until Monday. This is an automatic reply.' }))).toMatchObject({ kind: 'ignored', reason: expect.stringMatching(/automatic/) });
  });
  it('a forward of a customer’s change to an EXISTING job goes to a person (the forward cannot prove who wrote it) and changes nothing', async () => {
    const c = await clearEnquiry('Fwd target', ENQ('fwd target goods'), 'real.customer@fwdtarget.example');
    const ref = (await job(c.id)).reference;
    const out = await inbound(mail({ from: colleague, subject: 'Fwd: change', body: `Please deal.\n\n---------- Forwarded message ---------\nFrom: real.customer@fwdtarget.example\nSubject: ${ref}\n\nPlease change the weight to 900 kg for ${ref}.`, to: [mailbox.address] }));
    expect(out).toMatchObject({ kind: 'linked', jobId: c.id, as: 'needs_review' });
    expect(pendingAmendment(await job(c.id))).toBeNull();
    expect((await events(c.id, 'inbound.needs_review'))[0]!.summary).toMatch(/forwarded by/);
  });
});

describe('mail the rules cannot read is put in front of a person', () => {
  const arabic = 'مرحباً، نرغب بعرض سعر لشحن حاوية 40 قدم من بوسان إلى ميناء حمد. شكراً.';
  it('LIVE MODEL: a call that FAILS is not "the model says it is not an enquiry": the mail goes to a person; only a real answer may set it aside', async () => {
    const body = 'We have 15 tons of steel coils at Busan. Kindly advise your best rates to Hamad.';
    // The API refused the call (as it did when the schema had too many optional fields): readJson gives null and counts a failure.
    const failing = { id: 'test:failing', failures: 0, async readJson() { this.failures++; return null; } };
    const a = await handleInboundMail(db, T, mail({ subject: 'Steel coils', body, from: 'fail1@steel.example' }), { reader: failing, now: NOW, mailbox });
    expect(a).toMatchObject({ kind: 'triage' }); // not dropped
    expect(failing.failures).toBeGreaterThan(0);
    // The model answered, and says it is not an enquiry: that stands.
    const answering = { id: 'test:answering', failures: 0, async readJson(t: { name: string }) { return t.name === 'enquiry' ? { is_enquiry: false, customer_name: null, direction: null, mode: null, origin_country: null, origin_port: null, destination_country: null, destination_port: null, commodity: null, container_type: null, container_count: null, weight_kg: null, volume_cbm: null, incoterm: null, ready_date: null, required_by: null, confidence: 'certain', consignee_name: '', notify_party: '', shipper_name: '', vgm_kg: 0 } : null; } };
    const b = await handleInboundMail(db, T, mail({ subject: 'Steel coils', body, from: 'fail2@steel.example' }), { reader: answering, now: NOW, mailbox });
    expect(b).toMatchObject({ kind: 'ignored', reason: expect.stringMatching(/reader judged it is not an enquiry/) });
  });

  it('an Arabic enquiry with no language model goes to triage, and a person can make a job from it (nothing of its text is kept)', async () => {
    const am = mail({ from: 'ahmad@arabic-customer.example', fromName: 'Ahmad', subject: 'طلب عرض سعر', body: arabic });
    const out = await inbound(am);
    expect(out).toMatchObject({ kind: 'triage', why: expect.stringMatching(/Arabic/) });
    const t = await tx(async (x) => (await x.query(`SELECT id, kind, subject, data::text AS data FROM inbound_triage WHERE id = $1`, [(out as { triageId: string }).triageId])).rows[0]);
    expect(t).toMatchObject({ kind: 'unreadable', subject: 'طلب عرض سعر' });
    expect(t.data).not.toContain('حاوية'); // what the mail said is never stored
    expect(await inbound(am)).toMatchObject({ kind: 'ignored' }); // the same mail read again adds nothing
    expect((await tx((x) => listTriage(x, salesPerson))).filter((r) => r.from_addr === 'ahmad@arabic-customer.example')).toHaveLength(1);
    const made = await tx((x) => resolveTriage(x, salesPerson, t.id, 'make_job', NOW));
    expect(await job(made.jobId!)).toMatchObject({ customer_email: 'ahmad@arabic-customer.example', customer_name: 'Ahmad', stage: 'enquiry' });
    await expect(tx((x) => resolveTriage(x, salesPerson, t.id, 'dismiss', NOW))).rejects.toMatchObject({ code: 'conflict' }); // dealt with once
  });
  it('with a language model, its "not an enquiry" stands; newsletters and no-reply senders never reach a person', async () => {
    const no = { id: 'stub', readJson: async () => ({ is_enquiry: false }) };
    const withModel = (m: MailText) => handleInboundMail(db, T, m, { reader: no, now: NOW, mailbox });
    expect((await withModel(mail({ from: 'x@arabic-customer.example', subject: 'مرحبا', body: arabic }))).kind).toBe('ignored');
    expect((await inbound(mail({ from: 'no-reply@shop.example', subject: 'عرض سعر', body: arabic }))).kind).toBe('ignored');
    expect((await inbound(mail({ from: 'promo@shop.example', subject: 'Newsletter', body: arabic + ' إلغاء الاشتراك' }))).kind).toBe('ignored');
    expect((await inbound(mail({ from: 'friend@x.example', subject: 'Hello', body: 'Are you coming to the wedding on Friday?' }))).kind).toBe('ignored');
  });
  it('English that names a place and cargo but is not read as an enquiry is shown to a person; dismissing it is one click', async () => {
    const out = await inbound(mail({ from: 'odd@x.example', subject: 'Cargo', body: 'busan hamad 40hc fob' }));
    expect(out).toMatchObject({ kind: 'triage', why: expect.stringMatching(/names a place and cargo/) });
    await tx((x) => resolveTriage(x, salesPerson, (out as { triageId: string }).triageId, 'dismiss', NOW));
    expect((await tx((x) => listTriage(x, salesPerson))).some((r) => r.id === (out as { triageId: string }).triageId)).toBe(false);
  });
});

describe('a reroute is not a new job, and a second shipment is not an amendment', () => {
  const who = 'reroute@thread.example';
  const open = async (cargo: string, who2 = who) => clearEnquiry('Reroute test', `Please quote LCL from Busan to Hamad port. Cargo: ${cargo}. 500 kg, 2 cbm. Ready 19 Jan 2027. FOB.`, who2);
  it('"change the discharge port to Jebel Ali" is a one-field change', async () => {
    const c = await open('reroute one');
    const before = await jobCount();
    const out = await inbound(reply(c.m.messageId!, 'Reroute test', 'Please change the discharge port to Jebel Ali.', who));
    expect(out).toMatchObject({ kind: 'linked', as: 'amendment' });
    expect(await jobCount()).toBe(before);
    expect(pendingAmendment(await job(c.id))!.changes).toMatchObject({ destination_country: { from: 'QA', to: 'AE' } });
  });
  it('a whole route restated WITH "change"/"instead of" is still a change to this job', async () => {
    const c = await open('reroute full');
    const before = await jobCount();
    const out = await inbound(reply(c.m.messageId!, 'Reroute test', 'Please quote LCL from Busan to Jebel Ali instead of Hamad.', who));
    expect(out).toMatchObject({ kind: 'linked', as: 'amendment' });
    expect(await jobCount()).toBe(before);
  });
  it('a different route with NO cue about being new or a change is unclear: a person decides, and either answer works', async () => {
    const c = await open('reroute unclear');
    const before = await jobCount();
    const m = reply(c.m.messageId!, 'Reroute test', 'Please quote LCL from Shanghai to Jebel Ali, 2 cbm.', who);
    const out = await inbound(m);
    expect(out).toMatchObject({ kind: 'triage', why: expect.stringMatching(/new shipment or change of route/) });
    expect(await jobCount()).toBe(before); // nothing was created or changed on a guess
    expect(pendingAmendment(await job(c.id))).toBeNull();
    expect((await events(c.id, 'inbound.needs_decision')).length).toBe(1);
    const triageId = (out as { triageId: string }).triageId;
    expect((await tx((x) => listTriage(x, salesPerson))).find((r) => r.id === triageId)).toMatchObject({ kind: 'new_or_change', job_reference: (await job(c.id)).reference });
    // "It is a change": the route change is proposed on THIS job.
    await tx((x) => resolveTriage(x, salesPerson, triageId, 'as_change', NOW));
    expect(pendingAmendment(await job(c.id))!.changes).toMatchObject({ origin_country: { from: 'KR', to: 'CN' }, destination_country: { from: 'QA', to: 'AE' } });
    expect(await jobCount()).toBe(before);
    // Another unclear one, decided the other way: "it is a new shipment".
    const c2 = await open('reroute unclear two', 'reroute2@thread.example');
    const o2 = await inbound(reply(c2.m.messageId!, 'Reroute test', 'Please quote LCL from Mundra to Jebel Ali, 3 cbm.', 'reroute2@thread.example'));
    const made = await tx((x) => resolveTriage(x, salesPerson, (o2 as { triageId: string }).triageId, 'as_new', NOW));
    expect(await job(made.jobId!)).toMatchObject({ origin_country: 'IN', destination_country: 'AE' });
    expect((await job(made.jobId!)).details).toMatchObject({ related_job: (await job(c2.id)).reference });
    expect(pendingAmendment(await job(c2.id))).toBeNull();
  });
  it('different route AND different goods, or "new order", is a new shipment', async () => {
    const c = await open('reroute goods');
    const before = await jobCount();
    const diff = await inbound(reply(c.m.messageId!, 'Reroute test', 'Please quote LCL from Mundra to Jebel Ali. Cargo: marble tiles. 2 cbm.', who));
    expect(diff).toMatchObject({ kind: 'linked', detail: expect.stringMatching(/new job/) });
    const c3 = await open('reroute cue', 'cue@thread.example');
    const cue = await inbound(reply(c3.m.messageId!, 'Reroute test', 'New order: please quote LCL from Busan to Jebel Ali, 2 cbm.', 'cue@thread.example'));
    expect(cue).toMatchObject({ kind: 'linked', detail: expect.stringMatching(/new job/) });
    expect(await jobCount()).toBe(before + 3); // c3's own job plus the two new ones
  });
  it('on a BOOKED job a full-route "change" is a late amendment, not a new job', async () => {
    const c = await open('reroute booked', 'booked@thread.example');
    await tx((t) => setStage(t, salesPerson, c.id, 'booked'));
    await tx((t) => handOff(t, salesPerson, c.id, 'documentation'));
    const before = await jobCount();
    const out = await inbound(reply(c.m.messageId!, 'Reroute test', 'Please change it: LCL from Busan to Jebel Ali, not Hamad.', 'booked@thread.example'));
    expect(out).toMatchObject({ kind: 'linked', as: 'amendment' });
    expect(await jobCount()).toBe(before);
  });
});

describe('what the mail names overrides the thread', () => {
  it('a job reference or a held number in the NEW text wins over the conversation; one only in the inherited subject does not', async () => {
    const a = await clearEnquiry('Thread A', 'Please quote LCL from Busan to Hamad port. Cargo: override a. 500 kg, 2 cbm. Ready 21 Jan 2027. FOB. Booking ref BK900001.', 'ovr@thread.example');
    await tx((t) => cancelJob(t, salesPerson, a.id, 'test'));
    const bMail = reply(a.m.messageId!, 'Thread A', 'New order: please quote LCL from Shanghai to Jebel Ali, 3 cbm. Cargo: override b. Ready 22 Jan 2027. FOB.', 'ovr@thread.example');
    await inbound(bMail);
    const b = await tx(async (t) => jobRow((await t.query(`SELECT * FROM job WHERE commodity = 'override b'`)).rows[0]));
    const refA = (await job(a.id)).reference;
    const onThread = (subject: string, body: string) => ({ ...reply(bMail.messageId!, 'Thread A', body, 'ovr@thread.example'), subject, references: [a.m.messageId!, bMail.messageId!] });
    // No mention of A: the thread's current job (B).
    expect(await inbound(onThread('RE: Thread A', 'Please change the weight to 450 kg.'))).toMatchObject({ jobId: b.id });
    // The text names A: that is the job (A is closed, so a person is shown it; the point is WHICH job).
    expect(await inbound(onThread('RE: Thread A', `About ${refA}: where is the cargo? Any update?`))).toMatchObject({ jobId: a.id });
    // A held booking number of A in the text also overrides.
    expect(await inbound(onThread('RE: Thread A', 'Booking BK900001: any update on it?'))).toMatchObject({ jobId: a.id });
    // The reference only in the inherited subject does NOT pull a reply about B back to A.
    expect(await inbound(onThread(`RE: [${refA}] Thread A`, 'Where is my cargo? Any update?'))).toMatchObject({ jobId: b.id });
  });
});

describe('late changes: what it touches, the next cut-off, the carrier’s message; never applied on its own', () => {
  const docsPerson: Actor = { label: 'user:docs-person', userId: randomUUID(), role: 'staff', functions: ['documentation', 'operations'] };
  const ENQ = (cargo: string) => `Please quote LCL from Busan to Hamad port. Cargo: ${cargo}. 600 kg, 2 cbm. Ready 25 Nov 2026. FOB.`;

  /** A booked job in Documentation, booked with Han River. */
  async function lateJob(customer: string, cargo: string) {
    const c = await clearEnquiry('Late job', ENQ(cargo), customer);
    await tx((t) => setStage(t, salesPerson, c.id, 'booked'));
    await tx((t) => handOff(t, salesPerson, c.id, 'documentation'));
    await tx(async (t) => {
      const p = (await t.query(`SELECT id, emails FROM freight_partner WHERE name = 'Han River'`)).rows[0];
      await t.query(`INSERT INTO job_message (tenant_id, job_id, kind, partner_id, to_addrs, subject, body, created_by, status) VALUES (app_current_tenant(), $1, 'booking_confirmation', $2, $3, 'booking', 'body', 'user:test', 'sent')`, [c.id, p.id, p.emails]);
    });
    return { ...c, shipmentId: (await job(c.id)).shipment_id! };
  }
  async function addDoc(shipmentId: string, docType: string, fields: Record<string, { raw: string; norm?: unknown }> = {}) {
    await tx(async (t) => {
      const env = (await t.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES (app_current_tenant(), 'manual_upload', $1, 'k') RETURNING id`, [randomUUID()])).rows[0].id;
      const doc = (await t.query(`INSERT INTO document (tenant_id, shipment_id, doc_type, doc_type_source, status) VALUES (app_current_tenant(), $1, $2, 'user', 'applied') RETURNING id`, [shipmentId, docType])).rows[0].id;
      const ver = (await t.query(`INSERT INTO document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan) VALUES (app_current_tenant(), $1, 1, $2, 'k', 'f.pdf', 'application/pdf', 1, $3, 'clean') RETURNING id`, [doc, randomUUID().replace(/-/g, '').padEnd(64, '0'), env])).rows[0].id;
      for (const [path, f] of Object.entries(fields)) await t.query(`INSERT INTO extracted_field (tenant_id, document_version_id, path, value_raw, value_norm, value_type, confidence, source) VALUES (app_current_tenant(), $1, $2, $3, $4, 'text', 0.99, 'llm')`, [ver, path, f.raw, f.norm ? JSON.stringify(f.norm) : null]);
    });
  }
  const view = (id: string) => tx((t) => lateAmendmentView(t, docsPerson, id, NOW));
  const ask = (c: { m: MailText }, customer: string, body: string) => inbound(reply(c.m.messageId!, 'Late job', body, customer));
  const carrierDraft = async (id: string) => (await messages(id, 'amendment_request'))[0];

  it('BEFORE the SI cut-off: update the instructions, no cost; the draft to the carrier, the documents and the next cut-off are shown; applying changes our record only', async () => {
    const who = 'late1@late.example';
    const c = await lateJob(who, 'late one');
    await tx((t) => setCutoffs(t, docsPerson, c.id, { si: '2026-11-20T12:00', vgm: '2026-11-20T18:00', cargo: '2026-11-21T10:00' }));
    await addDoc(c.shipmentId, 'draft_bill_of_lading', { 'parties.consignee_name': { raw: 'Old Consignee LLC' } });
    const out = await ask(c, who, 'The consignee on the bill of lading must be changed to Gulf Home Trading WLL.');
    expect(out).toMatchObject({ kind: 'linked', as: 'amendment', detail: 'changes proposed; routed to documentation' });
    expect((await events(c.id, 'amendment.late'))[0]!.summary).toMatch(/LATE CHANGE \(before the shipping-instruction cut-off\).*No cost.*Next cut-off: shipping-instruction cut-off 2026-11-20 12:00 local.*A request to Han River is drafted/s);
    const v = (await view(c.id))!;
    expect(v).toMatchObject({ level: 'before_si', cost: 'No cost', next_cutoff: { name: 'Shipping-instruction cut-off', local: '2026-11-20T12:00', confirmed: true }, carrier: { name: 'Han River' }, can_apply: true });
    expect(v.cutoffs.source).toBe('entered by hand');
    expect(v.changes).toEqual({ consignee_name: { from: 'Old Consignee LLC', to: 'Gulf Home Trading WLL' } });
    expect(v.documents.map((d) => d.label)).toEqual(expect.arrayContaining(['Shipping instruction', 'Draft B/L', 'Cargo manifest', 'Customs declaration']));
    expect(v.documents.find((d) => d.type === 'draft_bill_of_lading')).toMatchObject({ on_file: true, action: 'Update it' });
    const m = (await carrierDraft(c.id))!;
    expect(m).toMatchObject({ status: 'draft', to_addrs: ['rates@hanriver.example'] });
    expect(m.body).toMatch(/consignee: Old Consignee LLC → Gulf Home Trading WLL/);
    expect(m.body).toMatch(/Please update the shipping instructions as above/);
    // Nothing happened on its own.
    expect((await job(c.id)).details).not.toHaveProperty('parties');
    expect(pendingAmendment(await job(c.id))).not.toBeNull();
    // A person applies it: our record only, the carrier's request is still a draft.
    await tx((t) => applyAmendment(t, docsPerson, c.id));
    expect((await job(c.id)).details).toMatchObject({ parties: { consignee_name: 'Gulf Home Trading WLL' } });
    expect((await events(c.id, 'amendment.applied_late'))[0]!.summary).toMatch(/This does NOT change the documents/);
    expect((await carrierDraft(c.id))!.status).toBe('draft');
    expect(pendingAmendment(await job(c.id))).toBeNull();
  });

  it('AFTER the VGM/cargo cut-off: it may miss the vessel and needs the carrier’s agreement', async () => {
    const who = 'late2@late.example';
    const c = await lateJob(who, 'late two');
    await tx((t) => setCutoffs(t, docsPerson, c.id, { si: '2026-11-09T12:00', vgm: '2026-11-10T18:00', cargo: '2026-11-11T10:00' }));
    await ask(c, who, 'Please change the notify party to Al Noor Logistics.');
    const v = (await view(c.id))!;
    expect(v).toMatchObject({ level: 'after_cutoff', next_cutoff: null });
    expect(v.why[0]).toMatch(/cut-off.*passed/);
    expect(v.documents.find((d) => d.type === 'shipping_instruction')!.action).toBe('Needs the carrier’s agreement');
    expect((await carrierDraft(c.id))!.body).toMatch(/a cut-off for this booking has passed.*tell us whether the vessel can still be made, and advise any charge/s);
    expect((await events(c.id, 'amendment.late'))[0]!.summary).toMatch(/may miss the vessel.*Every recorded cut-off has passed/s);
  });

  it('AFTER the B/L is issued: a B/L amendment (usually a fee) and the manifest; a weight and a VGM together', async () => {
    const who = 'late3@late.example';
    const c = await lateJob(who, 'late three');
    await addDoc(c.shipmentId, 'final_bill_of_lading', { 'parties.consignee_name': { raw: 'Gulf Home' } });
    await ask(c, who, 'Please change: the weight is now 700 kg and the VGM is 760 kg.');
    const v = (await view(c.id))!;
    expect(v.level).toBe('bl_issued');
    expect(v.changes).toMatchObject({ weight_kg: { from: 600, to: 700 }, vgm_kg: { to: 760 } });
    expect(v.documents.find((d) => d.type === 'final_bill_of_lading')).toMatchObject({ on_file: true, action: 'Amend the B/L with the carrier (usually a fee)' });
    expect(v.documents.find((d) => d.type === 'manifest')!.action).toBe('The carrier corrects the manifest');
    expect(v.documents.map((d) => d.type)).toEqual(expect.arrayContaining(['vgm_declaration', 'packing_list']));
    expect((await carrierDraft(c.id))!.body).toMatch(/The bill of lading has already been issued\. Please tell us how to amend it, the amendment fee, and confirm that the manifest will be corrected/);
    expect((await job(c.id)).weight_kg).toBe(600); // untouched
    await tx((t) => applyAmendment(t, docsPerson, c.id));
    expect(await job(c.id)).toMatchObject({ weight_kg: 700 });
    expect((await job(c.id)).details).toMatchObject({ parties: { vgm_kg: 760 } });
  });

  it('AFTER the declaration is filed: a customs amendment with a possible penalty', async () => {
    const who = 'late4@late.example';
    const c = await lateJob(who, 'late four');
    await tx((t) => t.query(`INSERT INTO customs_declaration (tenant_id, job_id, status) VALUES (app_current_tenant(), $1, 'submitted')`, [c.id]));
    await ask(c, who, 'Please change the shipper to Busan Parts Co Ltd.');
    const v = (await view(c.id))!;
    expect(v).toMatchObject({ level: 'declaration_filed', cost: expect.stringMatching(/penalty/) });
    expect(v.documents.find((d) => d.type === 'customs_declaration')!.action).toBe('Amend the declaration with customs');
    expect((await carrierDraft(c.id))!.body).toMatch(/customs declaration filed/);
    expect((await events(c.id, 'amendment.late'))[0]!.summary).toMatch(/customs penalty is possible/i);
  });

  it('cut-offs are read from the carrier’s booking confirmation when it is on the file', async () => {
    const who = 'late5@late.example';
    const c = await lateJob(who, 'late five');
    const dt = (date: string, time: string) => ({ raw: `${date} ${time}`, norm: { t: 'datetime', v: { date, time } } });
    await addDoc(c.shipmentId, 'booking_confirmation', { 'cutoffs.si': dt('2026-11-18', '10:00'), 'cutoffs.vgm': dt('2026-11-17', '14:00'), 'cutoffs.cargo': dt('2026-11-19', '08:00'), 'cutoffs.timezone_note': { raw: 'all times local at port of loading' } });
    await ask(c, who, 'Please change the consignee to Gulf Home Trading WLL.');
    const v = (await view(c.id))!;
    expect(v.cutoffs).toMatchObject({ source: 'booking confirmation', si: '2026-11-18T10:00', vgm: '2026-11-17T14:00', cargo: '2026-11-19T08:00', note: 'all times local at port of loading' });
    expect(v.next_cutoff).toMatchObject({ name: 'VGM cut-off', local: '2026-11-17T14:00', confirmed: true }); // the earliest still ahead
    expect(v.level).toBe('before_si');
  });

  it('no cut-off recorded says so and asks to confirm them with the carrier', async () => {
    const who = 'late6@late.example';
    const c = await lateJob(who, 'late six');
    await ask(c, who, 'Please change the consignee to Gulf Home Trading WLL.');
    expect((await view(c.id))!.cutoffs.source).toBe('none');
    expect((await events(c.id, 'amendment.late'))[0]!.summary).toMatch(/not known how far the booking has gone.*No cut-off is recorded\./s);
  });

  it('ANY change request past Sales is handed to the holding department with an alert, kept visible, and escalated if nobody picks it up', async () => {
    const who = 'late8@late.example';
    const c = await lateJob(who, 'late eight');
    const person = randomUUID();
    await tx(async (t) => {
      await t.query(`INSERT INTO app_user (id, tenant_id, email, display_name, role, shipment_scope, department) VALUES ($1, app_current_tenant(), $2, 'Docs Person', 'documentation', 'all', 'documentation')`, [person, `docs-${person}@late.example`]);
      await t.query(`INSERT INTO app_user (tenant_id, email, display_name, role, shipment_scope) VALUES (app_current_tenant(), $1, 'Boss', 'manager', 'all')`, [`boss-${person}@late.example`]);
    });
    const me: Actor = { ...docsPerson, userId: person };
    // Not a field we parse: broad detection still catches it.
    const out = await ask(c, who, 'Please correct the HS code and the marks on the documents, they are wrong.');
    expect(out).toMatchObject({ kind: 'linked' });
    const reqs = await tx((t) => listLateRequests(t, docsPerson, { jobId: c.id }));
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ status: 'open', kind: 'change', level: 'unknown', verified: true, department: expect.any(String) });
    expect(reqs[0]!.request_text).toMatch(/HS code and the marks/);
    const alerts = await tx(async (t) => (await t.query(`SELECT user_id FROM user_alert WHERE job_id = $1 AND kind = 'late_change'`, [c.id])).rows);
    expect(alerts.length).toBeGreaterThan(0);
    // The same mail again is not a second request.
    expect(await tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM late_request WHERE job_id = $1`, [c.id])).rows[0].n)).toBe(1);
    // Nobody picks it up: reminder, then managers (level is unknown, so sooner).
    const later = (m: number) => new Date(Date.now() + m * 60_000);
    expect(await tx((t) => escalateLateRequests(t, later(35)))).toContain(`${(await job(c.id)).reference}: step 1`);
    expect(await tx((t) => escalateLateRequests(t, later(36)))).not.toContain(`${(await job(c.id)).reference}: step 1`); // once
    expect((await tx((t) => escalateLateRequests(t, later(70)))).join()).toMatch(/step 2/);
    expect(await tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM user_alert WHERE job_id = $1 AND kind = 'late_change_escalated'`, [c.id])).rows[0].n)).toBeGreaterThan(0);
    // Someone takes it: escalation stops, and it can be closed.
    await tx((t) => acknowledgeLateRequest(t, me, reqs[0]!.id));
    expect((await tx((t) => escalateLateRequests(t, later(600)))).join()).not.toContain((await job(c.id)).reference);
    await tx((t) => resolveLateRequest(t, me, reqs[0]!.id, 'handled', 'amended with carrier'));
    expect((await tx((t) => listLateRequests(t, docsPerson, { jobId: c.id })))).toHaveLength(0);
  });

  it('operations: who issued the document, the pending state, the fee as a charge, and the customer notice (a draft, once)', async () => {
    const who = 'late9@late.example';
    const c = await lateJob(who, 'late nine');
    const person = randomUUID();
    await tx((t) => t.query(`INSERT INTO app_user (id, tenant_id, email, display_name, role, shipment_scope, department) VALUES ($1, app_current_tenant(), $2, 'Ops', 'documentation', 'all', 'operations')`, [person, `ops-${person}@late.example`]));
    const me: Actor = { ...docsPerson, userId: person };
    await ask(c, who, 'The port of discharge must be changed to Dammam, and the HS code is wrong.');
    const [req] = await tx((t) => listLateRequests(t, me, { jobId: c.id }));
    expect(req).toMatchObject({ reason: 'cargo description or HS code', reason_rank: 1 }); // the dearest reason found wins the order
    // A house B/L on the file means we issued it.
    await addDoc(c.shipmentId, 'final_bill_of_lading', { 'refs.house_bl_no': { raw: 'HBL-77' } });
    await tx((t) => updateLateHandling(t, me, req!.id, { carrier_state: 'asked', fee: { amount: 150, currency: 'usd', payer: 'customer' } }));
    await tx((t) => updateLateHandling(t, me, req!.id, { fee: { amount: 150, currency: 'USD', payer: 'customer' } })); // saved twice: still one charge each way
    const row = (await tx(async (t) => (await t.query(`SELECT issuer, carrier_state, fee_amount FROM late_request WHERE id = $1`, [req!.id])).rows[0]));
    expect(row).toMatchObject({ issuer: 'nvocc', carrier_state: 'asked', fee_amount: 150 });
    expect((await job(c.id)).details).toHaveProperty('pending_confirmation');
    const charges = await tx(async (t) => (await t.query(`SELECT direction, amount::float AS amount FROM job_charge WHERE job_id = $1 AND source_ref LIKE 'late_fee%' ORDER BY direction`, [c.id])).rows);
    expect(charges).toEqual([{ direction: 'payable', amount: 150 }, { direction: 'receivable', amount: 150 }]);
    const n1 = await tx((t) => draftFeeNotice(t, me, req!.id));
    const n2 = await tx((t) => draftFeeNotice(t, me, req!.id));
    expect(n1.existed).toBe(false);
    expect(n2).toMatchObject({ existed: true, messageId: n1.messageId });
    const notice = (await messages(c.id, 'late_fee_notice'))[0]!;
    expect(notice).toMatchObject({ status: 'draft', to_addrs: [who] });
    expect(notice.body).toMatch(/150\.00 USD.*invoiced to you at cost.*not start the amendment until you do/s);
    await tx((t) => updateLateHandling(t, me, req!.id, { carrier_state: 'confirmed' }));
    expect((await job(c.id)).details).not.toHaveProperty('pending_confirmation'); // confirmed: no longer pending
  });

  it('THE CARRIER’S ANSWER is read and put on the request as a suggestion; nothing is recorded until a person confirms', async () => {
    const who = 'late10@late.example';
    const c = await lateJob(who, 'late ten');
    const person = randomUUID();
    await tx((t) => t.query(`INSERT INTO app_user (id, tenant_id, email, display_name, role, shipment_scope, department) VALUES ($1, app_current_tenant(), $2, 'Docs', 'documentation', 'all', 'documentation')`, [person, `docs10-${person}@late.example`]));
    await ask(c, who, 'Please change the consignee to Gulf Home Trading WLL.');
    const draft = (await carrierDraft(c.id))!;
    const rfc = `<amend-${randomUUID()}@marsa.test>`;
    await tx((t) => t.query(`UPDATE job_message SET status = 'sent', sent_at = now(), rfc_message_id = $2, rfc_message_id_hash = $3 WHERE id = $1`, [draft.id, rfc, hashId(rfc)]));
    const m: MailText = { messageId: `<carrier-${randomUUID()}@han.example>`, from: 'ops@hanriver.example', to: ['docs@marsa.test'], subject: 'RE: Amendment request', date: NOW, inReplyTo: [rfc], references: [rfc],
      body: 'Dear team,\n\nWell noted, we can amend the B/L. Amendment fee USD 75 applies.\nCargo can still make the vessel.\n\nOn Mon, MARSA wrote:\n> cannot accept' };
    expect(await inbound(m)).toMatchObject({ kind: 'booking_reply' });
    const row = await tx(async (t) => (await t.query(`SELECT carrier_reply, carrier_state, fee_amount FROM late_request WHERE job_id = $1`, [c.id])).rows[0]);
    expect(row.carrier_reply).toMatchObject({ verdict: 'accepted', fee: { amount: 75, currency: 'USD' }, vessel: 'ok', from: 'ops@hanriver.example' });
    expect(row.carrier_reply.excerpt).not.toMatch(/cannot accept/); // the quoted history is not their answer
    expect(row).toMatchObject({ carrier_state: 'not_asked', fee_amount: null }); // a reading, not a record
    expect(await tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM job_charge WHERE job_id = $1 AND source_ref LIKE 'late_fee%'`, [c.id])).rows[0].n)).toBe(0);
    expect((await events(c.id, 'amendment_request.reply'))[0]!.summary).toMatch(/reads as ACCEPTED, fee 75 USD; they say the vessel can still be made.*not a record/s);
    expect(await tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM user_alert WHERE job_id = $1 AND data ->> 'carrier_replied' = 'true'`, [c.id])).rows[0].n)).toBeGreaterThan(0);
  });

  it('dismissing withdraws the carrier’s draft; Sales cannot see another department’s late change; a closed job cannot be amended', async () => {
    const who = 'late7@late.example';
    const c = await lateJob(who, 'late seven');
    await ask(c, who, 'Please change the notify party to Al Noor Logistics.');
    expect(await carrierDraft(c.id)).toBeDefined();
    await expect(tx((t) => lateAmendmentView(t, salesPerson, c.id, NOW))).rejects.toMatchObject({ code: 'not_found' });
    await tx((t) => dismissAmendment(t, docsPerson, c.id));
    expect(await carrierDraft(c.id)).toBeUndefined();
    expect(pendingAmendment(await job(c.id))).toBeNull();
    await ask(c, who, 'Please change the notify party to Al Noor Logistics.');
    await tx((t) => cancelJob(t, docsPerson, c.id, 'closed'));
    await expect(tx((t) => applyAmendment(t, docsPerson, c.id))).rejects.toMatchObject({ code: 'conflict' });
  });

  it('a later proposal replaces the carrier’s draft rather than adding a second one', async () => {
    const who = 'late8@late.example';
    const c = await lateJob(who, 'late eight');
    await ask(c, who, 'Please change the notify party to Al Noor Logistics.');
    await ask(c, who, 'Sorry, also the consignee must be changed to Gulf Home Trading WLL.');
    expect(await messages(c.id, 'amendment_request')).toHaveLength(1);
    expect(Object.keys(pendingAmendment(await job(c.id))!.changes)).toEqual(['consignee_name']); // the newer request replaces the earlier
    expect((await carrierDraft(c.id))!.body).toMatch(/consignee/);
  });
});

describe('NO MAIL IS DROPPED: every inbound mail ends as handled, a job, a person, or noise, with a reason', () => {
  const OUTCOMES = ['handled', 'job', 'person', 'noise'];
  const ENQ = (cargo: string) => `Please quote LCL from Busan to Hamad port. Cargo: ${cargo}. 700 kg, 2 cbm. Ready 20 Jan 2027. FOB.`;
  const ledger = (m: MailText) => tx(async (t) => (await t.query(`SELECT outcome, reason FROM inbound_mail WHERE mail_hash = $1`, [hashId(m.messageId!)])).rows);
  async function pastSales(customer: string, cargo: string) {
    const c = await clearEnquiry('Past sales', ENQ(cargo), customer);
    await tx((t) => setStage(t, salesPerson, c.id, 'booked'));
    await tx((t) => handOff(t, salesPerson, c.id, 'documentation'));
    return c;
  }
  /** A message of ours that has been sent, so a reply to it is found by its id. */
  async function sentMessage(jobId: string, kind: string): Promise<string> {
    const rfc = `<ours-${randomUUID()}@marsa.test>`;
    await tx((t) => t.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by, status, sent_at, rfc_message_id, rfc_message_id_hash) VALUES (app_current_tenant(), $1, $2, '{}', 'ours', 'body', 'user:test', 'sent', $3, $4, $5)`, [jobId, kind, NOW, rfc, hashId(rfc)]));
    return rfc;
  }
  const staff = `colleague.${randomUUID().slice(0, 6)}@noor.test`;
  beforeAll(async () => { await tx((t) => createUser(t, { email: staff, displayName: 'Colleague', role: 'staff', department: 'sales', password: 'a-long-password-1' }, 'test')); });

  it('THE INVARIANT: a matrix of every shape of mail; each one leaves a row with an allowed outcome and a reason (none ends in "none")', async () => {
    const base = await clearEnquiry('Matrix base', ENQ('matrix base'), 'matrix@base.example');
    const ref = (await job(base.id)).reference;
    const cases: Array<[string, MailText, string[]]> = [
      ['a fresh enquiry', mail({ subject: 'Rate request', body: ENQ('matrix one'), from: 'matrix1@new.example' }), ['job']],
      ['our own mail', mail({ subject: 'Rate request', body: ENQ('own'), from: mailbox.address }), ['noise']],
      ['no sender', { ...mail({ subject: 'Hello', body: 'Hi' }), from: null }, ['noise']],
      ['a no-reply sender', mail({ subject: 'Your statement', body: 'Your statement is ready.', from: 'no-reply@bank.example' }), ['noise']],
      ['a newsletter', mail({ subject: 'News', body: 'Container rates are up. Unsubscribe here.', from: 'news@list.example' }), ['noise']],
      ['small talk', mail({ subject: 'Hello', body: 'Thanks for the lunch, see you soon.', from: 'friend@x.example' }), ['noise']],
      ['a job reference we do not have', mail({ subject: 'RE: JOB-2099-9999', body: 'Please update me.', from: 'someone@x.example' }), ['person']],
      ['a reply to a mail we never sent', mail({ subject: 'RE: something', body: 'Following up on my request.', from: 'someone2@x.example', inReplyTo: ['<unknown@x.example>'], references: ['<unknown@x.example>'] }), ['person']],
      ['a partner circular', mail({ subject: 'Rates update', body: 'Our new service starts in January.', from: 'rates@hanriver.example' }), ['noise']],
      ['a partner with a price, unprompted', mail({ subject: 'Rate', body: 'Our rate is USD 55 per cbm for Busan to Hamad.', from: 'rates@hanriver.example' }), ['person']],
      ['a colleague writing plainly', mail({ subject: 'Lunch', body: 'Are we still on?', from: staff }), ['person']],
      ['only copied, reads like an enquiry', mail({ subject: 'Quote', body: ENQ('cc matrix'), from: 'cc@matrix.example', to: ['other@x.example'], cc: [mailbox.address] }), ['person']],
      ['only copied, chatter', mail({ subject: 'Hi', body: 'See you.', from: 'cc2@matrix.example', to: ['other@x.example'], cc: [mailbox.address] }), ['noise']],
      ['documents and no text', { ...mail({ subject: 'Files', body: 'see attached', from: 'docs@matrix.example' }), attachmentNames: ['enquiry-form.pdf'] }, ['person']],
      ['an Arabic enquiry with no model', mail({ subject: 'عرض سعر', body: 'نريد عرض سعر لشحن حاوية من بوسان إلى الدوحة', from: 'arabic@matrix.example' }), ['person']],
      ['a status question on a job', mail({ subject: `${ref} status`, body: `Where is my cargo ${ref}?`, from: 'matrix@base.example' }), ['handled']],
      ['a forward from our own staff that could not be verified', { ...mail({ subject: 'Fwd: enquiry', body: `---------- Forwarded message ---------\nFrom: real@x.example\nSubject: enquiry\n\n${ENQ('forged')}`, from: staff, to: [mailbox.address] }), senderUnverified: true, senderNote: 'spf=fail' }, ['person']],
    ];
    for (const [name, m] of cases) await inbound(m);
    for (const [name, m, want] of cases) {
      const rows = await ledger(m);
      expect(rows, `${name}: no ledger row: the mail ended in none`).toHaveLength(1);
      expect(OUTCOMES, name).toContain(rows[0]!.outcome);
      expect(rows[0]!.reason.trim().length, `${name}: no reason`).toBeGreaterThan(3);
      expect(want, `${name}: ended as ${rows[0]!.outcome} (${rows[0]!.reason})`).toContain(rows[0]!.outcome);
    }
    // The same mail again is not a second row, and it keeps what it first ended as.
    await inbound(cases[0]![1]);
    expect(await ledger(cases[0]![1])).toHaveLength(1);
  });

  it('a failure while processing is not a loss: the mail goes to a person with the error', async () => {
    const m = mail({ subject: 'Rate request', body: ENQ('boom'), from: 'boom@new.example' });
    const out = await handleInboundMail(db, T, m, { reader: null, now: NOW, mailbox: { address: mailbox.address, userId: 'not-a-uuid' } });
    expect(out).toMatchObject({ kind: 'triage', why: expect.stringMatching(/could not be processed.*Nothing was lost/) });
    expect(await ledger(m)).toEqual([{ outcome: 'person', reason: expect.stringMatching(/could not be processed/) }]);
  });

  it('REPLIES TO OUR OWN MESSAGES are classified like any other mail: a late change replying to our status message is routed to the department that holds the job', async () => {
    const who = 'replies1@reply.example';
    const c = await pastSales(who, 'reply goods one');
    const rfc = await sentMessage(c.id, 'status_update');
    const out = await inbound(reply(rfc, 'Status', 'Thanks for the update. Please change the consignee on the bill of lading to Gulf Home Trading WLL.', who));
    expect(out).toMatchObject({ kind: 'linked', jobId: c.id, as: 'amendment' });
    expect(await tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM late_request WHERE job_id = $1 AND verified`, [c.id])).rows[0].n)).toBe(1);
    expect(await tx(async (t) => (await t.query(`SELECT replied_at IS NOT NULL AS done FROM job_message WHERE rfc_message_id = $1`, [rfc])).rows[0].done)).toBe(true); // the message answered is marked answered
  });
  it('a cancellation or a question in a reply to our document request is acted on, not just noted', async () => {
    const who = 'replies2@reply.example';
    const a = await clearEnquiry('Reply cancel', ENQ('reply goods two'), who);
    expect(await inbound(reply(await sentMessage(a.id, 'document_request'), 'Documents', 'We will not ship this any more, please cancel.', who))).toMatchObject({ kind: 'linked', jobId: a.id, as: 'cancellation' });
    expect((await job(a.id)).details).toHaveProperty('paused');
    const b = await clearEnquiry('Reply ask', ENQ('reply goods three'), 'replies3@reply.example');
    expect(await inbound(reply(await sentMessage(b.id, 'status_update'), 'Status', 'Where is the shipment now?', 'replies3@reply.example'))).toMatchObject({ kind: 'linked', jobId: b.id, as: 'status_question' });
  });
  it('a plain reply that says only what it answered keeps its old outcome (a note on the job for a person)', async () => {
    const who = 'replies4@reply.example';
    const c = await clearEnquiry('Reply note', ENQ('reply goods four'), who);
    expect(await inbound(reply(await sentMessage(c.id, 'invoice'), 'Invoice', 'Thanks.', who))).toEqual({ kind: 'booking_reply', jobId: c.id });
    expect((await events(c.id, 'invoice.reply')).length).toBe(1);
  });
  it('THE SENDER CHECK RUNS ON REPLIES TOO: an unverified sender, or someone who is not the customer, changes nothing and goes to a person', async () => {
    const who = 'replies5@reply.example';
    const c = await pastSales(who, 'reply goods five');
    const rfc = await sentMessage(c.id, 'status_update');
    const bad = await inbound({ ...reply(rfc, 'Status', 'Please change the consignee to Evil Trading LLC.', who), senderUnverified: true, senderNote: 'spf=fail' });
    expect(bad).toMatchObject({ kind: 'linked', as: 'needs_review', detail: expect.stringMatching(/could not be verified/) });
    const stranger = await inbound(reply(rfc, 'Status', 'Please change the consignee to Other Trading LLC.', 'stranger@elsewhere.example'));
    expect(stranger).toMatchObject({ kind: 'linked', as: 'needs_review', detail: expect.stringMatching(/not the customer on file/) });
    expect(pendingAmendment(await job(c.id))).toBeNull(); // nothing was proposed, nothing changed
    const late = await tx(async (t) => (await t.query(`SELECT verified FROM late_request WHERE job_id = $1 ORDER BY created_at`, [c.id])).rows);
    expect(late.map((r) => r.verified)).toEqual([false, false]); // handed to the department, marked as NOT verified
  });
});
