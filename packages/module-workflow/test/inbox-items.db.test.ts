import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany, setPolicies } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { handleInboundMail, inbox, type MailText } from '../src/index.ts';

/** Inbox items: one owner at a time, hand over / hand back / take, closing with a reason, the unmet-requests report, the sorting record and the mail-text policy. */
loadEnv();
let db: Db;
let T: string;
let owner: inbox.InboxActor, sam: inbox.InboxActor, kim: inbox.InboxActor, lee: inbox.InboxActor;
let teamId: string;
let mailbox: { address: string; userId: string };
const NOW = new Date('2026-11-12T08:00:00Z');
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const arabic = 'مرحباً، نرغب بعرض سعر لشحن حاوية 40 قدم من بوسان إلى ميناء حمد. شكراً.';
const mail = (o: Partial<MailText> = {}): MailText => ({ messageId: `<${randomUUID()}@customer.test>`, from: 'ahmad@arabic-customer.example', fromName: 'Ahmad', to: [mailbox.address], date: NOW, inReplyTo: [], references: [], subject: 'طلب عرض سعر', body: arabic, ...o });
const inbound = (m: MailText, extra: Record<string, unknown> = {}) => handleInboundMail(db, T, m, { reader: null, now: NOW, mailbox, ...extra } as never);
const itemOf = async (m: MailText) => { const out = await inbound(m); expect(out.kind).toBe('triage'); return (out as { triageId: string }).triageId; };
const policy = (p: Parameters<typeof setPolicies>[1]) => tx((t) => setPolicies(t, p, 'system:test'));

beforeAll(async () => {
  await migrate(); await seedReferenceTables(); db = createPool();
  const reg = await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' });
  T = reg.tenantId;
  teamId = (await tx(async (t) => (await t.query(`SELECT id FROM company_department WHERE name ILIKE 'Sales%' LIMIT 1`)).rows[0].id)) as string;
  const mk = async (name: string, role: 'staff' | 'manager', departmentId?: string) => {
    const id: string = await tx((t) => createUser(t, { email: `${name}.${randomUUID().slice(0, 6)}@noor.test`, displayName: name, role, password: 'a-long-password-1', departmentId }, 'test'));
    return { userId: id, label: `user:${id}`, role } as inbox.InboxActor;
  };
  owner = { userId: reg.userId, label: `user:${reg.userId}`, role: 'owner' };
  sam = await mk('Sam', 'staff', teamId); kim = await mk('Kim', 'staff', teamId); lee = await mk('Lee', 'staff', teamId);
  mailbox = { address: `sales.${randomUUID().slice(0, 6)}@noor.test`, userId: sam.userId };
});
afterAll(async () => db.end());
const get = (id: string) => tx((t) => inbox.getItem(t, id));

describe('a mail that needs a person becomes an item with one owner', () => {
  it('starts with the person whose mailbox it arrived in, is sorted, and keeps its text under the default policy', async () => {
    const id = await itemOf(mail());
    const i = (await get(id))!;
    expect(i).toMatchObject({ status: 'open', intent: 'rate_request', priority: 'normal', has_body: true });
    expect(i.owner!.user_id).toBe(sam.userId);
    const ev = await tx((t) => inbox.itemHistory(t, id));
    expect(ev.map((e) => e.kind)).toEqual(['created']);
    const led = await tx(async (t) => (await t.query(`SELECT intent, priority FROM inbound_mail WHERE outcome = 'person' ORDER BY created_at DESC LIMIT 1`)).rows[0]);
    expect(led).toEqual({ intent: 'rate_request', priority: 'normal' });
  });

  it('with no usable mailbox owner it starts with the company Owner', async () => {
    const id = await itemOf(mail({ subject: 'طلب عرض سعر - no owner' }));
    await tx((t) => t.query(`UPDATE inbound_triage SET assignee_user_id = NULL WHERE id = $1`, [id]));
    const { startItem } = inbox;
    await tx((t) => startItem(t, id, { mailboxUserId: randomUUID(), intent: 'rate_request', priority: 'normal' }));
    expect((await get(id))!.owner!.user_id).toBe(owner.userId);
  });

  it('keeps the text of its mail only as the policy says', async () => {
    await policy({ mail_body_storage: 'never' });
    expect((await get(await itemOf(mail({ subject: 'طلب عرض سعر ٢' }))))!.has_body).toBe(false);
    await policy({ mail_body_storage: 'on_handover_only' });
    expect((await get(await itemOf(mail({ subject: 'طلب عرض سعر ٣' }))))!.has_body).toBe(false); // fetched later, at hand-over, by the API
    await policy({ mail_body_storage: 'items_only' });
    expect((await get(await itemOf(mail({ subject: 'طلب عرض سعر ٤' }))))!.has_body).toBe(true);
  });
});

describe('take, hand over, hand back', () => {
  it('Take it moves it to you, once, and is recorded', async () => {
    const id = await itemOf(mail());
    const i = await tx((t) => inbox.takeItem(t, kim, id));
    expect(i.owner!.user_id).toBe(kim.userId);
    expect(i.handed_from!.user_id).toBe(sam.userId);
    expect((await tx((t) => inbox.itemHistory(t, id))).map((e) => e.kind)).toEqual(['created', 'taken']);
    await tx((t) => inbox.takeItem(t, kim, id)); // taking what is already yours changes nothing
    expect((await tx((t) => inbox.itemHistory(t, id))).length).toBe(2);
  });

  it('Hand over gives it to a person with a note, tells them, and Hand back returns it', async () => {
    const id = await itemOf(mail());
    await tx((t) => inbox.takeItem(t, sam, id));
    const h = await tx((t) => inbox.handOver(t, sam, id, { userId: kim.userId }, 'Kim knows this customer'));
    expect(h.owner!.user_id).toBe(kim.userId);
    expect(h.handed_from!.user_id).toBe(sam.userId);
    const alert = await tx(async (t) => (await t.query(`SELECT user_id, data FROM user_alert WHERE kind = 'mail_handed_over' AND data->>'item_id' = $1`, [id])).rows[0]);
    expect(alert.user_id).toBe(kim.userId);
    expect(alert.data.note).toBe('Kim knows this customer');
    const ev = await tx((t) => inbox.itemHistory(t, id));
    expect(ev.at(-1)).toMatchObject({ kind: 'handed_over', note: 'Kim knows this customer', to_name: 'Kim' });
    const back = await tx((t) => inbox.handBack(t, kim, id, 'not mine after all'));
    expect(back.owner!.user_id).toBe(sam.userId);
    expect(back.handed_from).toBeNull();
  });

  it('only the owner (or an Owner/Manager) hands over; handing back needs someone to hand back to', async () => {
    const id = await itemOf(mail());
    await tx((t) => inbox.takeItem(t, sam, id));
    await expect(tx((t) => inbox.handOver(t, kim, id, { userId: lee.userId }, null))).rejects.toThrow(/Take it first/);
    const fresh = await itemOf(mail());
    await expect(tx((t) => inbox.handBack(t, sam, fresh, null))).rejects.toThrow(/nobody to hand it back to/);
    await expect(tx((t) => inbox.handOver(t, owner, fresh, { userId: sam.userId }, null))).rejects.toThrow(/already have it/);
    await expect(tx((t) => inbox.handOver(t, owner, fresh, {}, null))).rejects.toThrow(/person or a team/);
    await expect(tx((t) => inbox.handOver(t, owner, fresh, { userId: randomUUID() }, null))).rejects.toThrow(/not an active member/);
  });

  it('handing it to a team gives it to the member with the fewest open items', async () => {
    // Sam holds two, Kim one, Lee none: a hand-over to the team goes to Lee.
    const mine = async (who: inbox.InboxActor) => { const id = await itemOf(mail()); await tx((t) => inbox.takeItem(t, who, id)); };
    await mine(sam); await mine(sam); await mine(kim);
    const id = await itemOf(mail());
    const h = await tx((t) => inbox.handOver(t, owner, id, { teamId }, null));
    expect(h.owner!.user_id).toBe(lee.userId);
  });
});

describe('closing', () => {
  it('needs the owner, a reason, and for "not something MARSA does" a category', async () => {
    const id = await itemOf(mail());
    await tx((t) => inbox.takeItem(t, sam, id));
    await expect(tx((t) => inbox.closeItem(t, kim, id, { reason: 'handled' }))).rejects.toThrow(/Take it first/);
    await expect(tx((t) => inbox.closeItem(t, sam, id, { reason: 'not_marsa' }))).rejects.toThrow(/what kind of request/);
    await expect(tx((t) => inbox.closeItem(t, sam, id, { reason: 'banana' as never }))).rejects.toThrow(/why you are closing/);
    const c = await tx((t) => inbox.closeItem(t, sam, id, { reason: 'not_marsa', category: 'quotation_elsewhere', note: 'we quote in our TMS' }));
    expect(c).toMatchObject({ status: 'dismissed', closed_reason: 'not_marsa', closed_category: 'quotation_elsewhere' });
    await expect(tx((t) => inbox.closeItem(t, sam, id, { reason: 'handled' }))).rejects.toThrow(/already closed/);
    expect((await tx((t) => inbox.itemHistory(t, id))).at(-1)).toMatchObject({ kind: 'closed', note: 'we quote in our TMS' });
  });
  it('an Owner or Manager may close what someone else holds; "handled" is a resolution', async () => {
    const id = await itemOf(mail());
    await tx((t) => inbox.takeItem(t, sam, id));
    expect(await tx((t) => inbox.closeItem(t, owner, id, { reason: 'handled' }))).toMatchObject({ status: 'resolved', closed_reason: 'handled' });
  });
  it('the older Sales buttons also leave a reason and an event', async () => {
    const id = await itemOf(mail());
    const { dismissTriage } = await import('../src/index.ts');
    await tx((t) => dismissTriage(t, { label: owner.label, userId: owner.userId, role: 'owner', functions: ['sales'] } as never, id));
    expect(await get(id)).toMatchObject({ status: 'dismissed', closed_reason: 'not_shipment' });
    expect((await tx((t) => inbox.itemHistory(t, id))).at(-1)!.kind).toBe('closed');
  });
});

describe('the monthly unmet-requests report', () => {
  it('counts what was closed as "not something MARSA does", by kind, for that month', async () => {
    const mk = async (category: inbox.UnmetCategory) => { const id = await itemOf(mail()); await tx((t) => inbox.closeItem(t, owner, id, { reason: 'not_marsa', category })); };
    await mk('accounts_or_payment'); await mk('accounts_or_payment'); await mk('customs_advice');
    const month = new Date().toISOString().slice(0, 7);
    const r = await tx((t) => inbox.unmetRequests(t, month));
    expect(r.byCategory.find((c) => c.category === 'accounts_or_payment')!.n).toBeGreaterThanOrEqual(2);
    expect(r.byCategory.find((c) => c.category === 'customs_advice')!.label).toBe('Customs advice');
    expect(r.total).toBe(r.byCategory.reduce((a, c) => a + c.n, 0));
    expect((await tx((t) => inbox.unmetRequests(t, '2020-01'))).total).toBe(0);
    await expect(tx((t) => inbox.unmetRequests(t, 'last month'))).rejects.toThrow(/2026-11/);
  });
});

describe('shadow sorting by a model', () => {
  const agreeing = async () => ({ intent: 'rate_request' as const, priority: 'normal' as const, model: 'fake' });
  const disagreeing = async () => ({ intent: 'complaint' as const, priority: 'urgent' as const, model: 'fake' });
  const ledger = async (subject: string) => tx(async (t) => (await t.query(`SELECT intent, priority FROM inbound_mail WHERE subject = $1`, [subject])).rows[0]);

  it('shadow (the default): logged beside the rules, changes nothing', async () => {
    await policy({ ai_sorting_mode: 'shadow' });
    await inbound(mail({ subject: 'shadow one' }), { sorter: agreeing });
    await inbound(mail({ subject: 'shadow two' }), { sorter: disagreeing });
    expect(await ledger('shadow two')).toEqual({ intent: 'rate_request', priority: 'normal' }); // the rules' choice stands
    const r = await tx((t) => inbox.agreementReport(t, 30));
    expect(r.total).toBeGreaterThanOrEqual(2);
    expect(r.agree).toBeGreaterThanOrEqual(1);
    expect(r.rate).toBeGreaterThan(0);
    expect(r.rate).toBeLessThan(1);
    expect(r.disagreements.find((d) => d.rule === 'rate_request' && d.ai === 'complaint')!.n).toBeGreaterThanOrEqual(1);
  });
  it('off: the model is not asked and nothing is logged', async () => {
    await policy({ ai_sorting_mode: 'off' });
    let asked = 0;
    await inbound(mail({ subject: 'off one' }), { sorter: async () => { asked++; return disagreeing(); } });
    expect(asked).toBe(0);
    expect(await tx(async (t) => Number((await t.query(`SELECT count(*) AS n FROM mail_sort_shadow s JOIN inbound_mail m ON m.mail_hash = s.mail_hash WHERE m.subject = 'off one'`)).rows[0].n))).toBe(0);
  });
  it('active (the owner\'s switch): the model\'s kind is the one used', async () => {
    await policy({ ai_sorting_mode: 'active' });
    await inbound(mail({ subject: 'active one' }), { sorter: disagreeing });
    expect(await ledger('active one')).toEqual({ intent: 'complaint', priority: 'urgent' });
    await policy({ ai_sorting_mode: 'shadow' });
  });
  it('a model that fails or answers badly changes nothing and is not logged', async () => {
    await inbound(mail({ subject: 'failing sorter' }), { sorter: async () => { throw new Error('down'); } });
    expect(await ledger('failing sorter')).toEqual({ intent: 'rate_request', priority: 'normal' });
  });
});

describe('summary, facts and routing on an item; pre-alerts', () => {
  const PRE = 'Dear team, pre-alert for container MSKU1234565, vessel MSC AURORA FA441W, ETD Busan 12 Dec, ETA Hamad 29 Dec. BL copy to follow.';
  it('an item carries a one-line summary, the facts read from its new text, and the function it is suggested for', async () => {
    const out = await inbound(mail({ subject: 'Pre-alert: MSKU1234565', body: `${PRE}\n\nOn Mon, 9 Nov 2026 Someone wrote:\n> older mail about container TGHU6204415 on MAERSK KOWLOON 441W`, from: 'agent@busan-agent.example' }));
    expect(out.kind).toBe('triage');
    const id = (out as { triageId: string }).triageId;
    const r = await tx(async (t) => (await t.query(`SELECT summary, facts, route_function FROM inbound_triage WHERE id = $1`, [id])).rows[0]);
    expect(r.summary).toBe('Pre-alert: MSKU1234565, on MSC AURORA FA441W, sails 12 Dec, ETA 29 Dec');
    expect(r.facts).toMatchObject({ containers: ['MSKU1234565'], vessel: 'MSC AURORA', voyage: 'FA441W', etd: '2026-12-12', eta: '2026-12-29' });
    expect(JSON.stringify(r.facts)).not.toContain('TGHU6204415'); // the quoted history is not read as this mail's
    expect(r.route_function).toBe('operations');
  });
  it('the item shows the team suggested for it, when the company has one with that function', async () => {
    const id = await itemOf(mail({ subject: 'Pre-alert: MSKU2345675 on MSC AURORA FA441W', body: PRE, from: 'agent2@busan-agent.example' }));
    const team = (await get(id))!.suggested_team!;
    expect(team).toBeTruthy();
    expect(await tx(async (t) => (await t.query(`SELECT 'operations' = ANY(functions) AS ok FROM company_department WHERE id = $1`, [team.id])).rows[0].ok)).toBe(true);
    expect((await get(id))!.summary).toMatch(/^Pre-alert:/);
  });
});

describe('a pre-alert on a job we hold goes on its timeline', () => {
  it('records what it says for Operations; the job itself is not changed by it', async () => {
    const enq = await inbound(mail({ subject: 'Rate request', body: 'Please quote LCL from Busan to Hamad port, 12 cbm. Cargo: auto parts.', from: 'buyer@prealert-customer.example', fromName: 'Buyer' }));
    expect(enq.kind).toBe('enquiry');
    const { jobId, reference } = enq as { jobId: string; reference: string };
    const before = await tx(async (t) => (await t.query(`SELECT stage, origin_port, destination_port FROM job WHERE id = $1`, [jobId])).rows[0]);
    await inbound(mail({ subject: `Re: [${reference}] Pre-alert`, from: 'buyer@prealert-customer.example', fromName: 'Buyer', body: `Pre-alert for ${reference}: container MSKU1234565, vessel MSC AURORA FA441W, ETD Busan 12 Dec, ETA Hamad 29 Dec.` }));
    const ev = await tx(async (t) => (await t.query(`SELECT kind, summary, data, department, actor FROM job_event WHERE job_id = $1 AND kind = 'pre_alert'`, [jobId])).rows);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ department: 'operations', actor: 'system:inbox' });
    expect(ev[0].summary).toMatch(/^Pre-alert: .*MSKU1234565.*MSC AURORA FA441W.*ETA 29 Dec/);
    expect(ev[0].data.facts).toMatchObject({ vessel: 'MSC AURORA', eta: '2026-12-29' });
    expect(await tx(async (t) => (await t.query(`SELECT stage, origin_port, destination_port FROM job WHERE id = $1`, [jobId])).rows[0])).toEqual(before);
  });
});
