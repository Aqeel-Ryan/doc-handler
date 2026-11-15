import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import {
  afterSent, applyAmendment, dismissAmendment, handleInboundMail, hashId, importPartners, jobMessages, jobRow, parsePartnerCsv, pendingAmendment, openQuestions, type Actor, type InboundOutcome, type MailText,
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

  it('a date that reads two ways (03/04/2026) and "5 tons" are asked, not picked', async () => {
    const { id: jid } = await clearEnquiry('Enquiry', 'Quote FCL from Busan to Hamad port, 1 x 40HC, cargo: tiles, 5 tons, ready 03/04/2026, FOB.');
    const j = await job(jid);
    expect(j).toMatchObject({ ready_date: null, weight_kg: null, container_count: 1 });
    expect(openQuestions(j).ambiguities.map((a) => a.field).sort()).toEqual(['ready_date', 'weight_kg']);
    const q = openQuestions(j).ambiguities.find((a) => a.field === 'ready_date')!;
    expect(q.options.map((o) => o.value)).toEqual(['2026-04-03', '2026-03-04']);
    // They are not route questions: the partners are asked now, and the customer is asked in parallel.
    expect((await messages(jid, 'rfq')).length).toBeGreaterThan(0);
    expect(await messages(jid, 'enquiry_clarification')).toHaveLength(1);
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

  it('applying it is one click; the partners already asked are flagged', async () => {
    const [rfq] = await messages(id, 'rfq');
    await markSent(rfq!.id);
    const j = await tx((t) => applyAmendment(t, salesPerson, id));
    expect(j.weight_kg).toBe(4000);
    expect(pendingAmendment(j)).toBeNull();
    expect((await events(id, 'amendment.applied'))[0]!.summary).toMatch(/partners were already asked for rates with the old details/);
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

  it('a cancellation is surfaced, never acted on', async () => {
    expect(await inbound(from('Sorry, we need to cancel this shipment, the order was called off.'))).toMatchObject({ kind: 'linked', as: 'cancellation' });
    expect((await events(id, 'customer.cancel_requested')).length).toBe(1);
    expect(await job(id)).toMatchObject({ status: 'open' });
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
