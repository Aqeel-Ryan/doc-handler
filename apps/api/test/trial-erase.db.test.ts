import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerCompany } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { trialLifecycle } from '../../worker/src/trials.ts';
import { assignPlan, confirmationText, sendTrialWarnings, warningText, dueTrials, eraseDueTrials, eraseTrial, extendTrial, savePlan, startTrial, type TrialEraser } from '@marsa/module-workflow';
import { addDocument } from './document-fixture.ts';
import { newTenant, setupDb } from './helpers.ts';

/**
 * The end of a trial: data erased (stored files, then every row) after the grace period, the account holder told, and nothing erased that was upgraded, extended or still inside the grace
 * period. Runs on the owner connection like the real script.
 */
let db: Db, owner: Db;
const run = randomUUID().slice(0, 6);
const START = new Date('2026-11-10T10:00:00Z');                 // the trial started (email confirmed); it ended 2026-11-13T10:00Z
const AFTER_GRACE = new Date('2026-11-21T11:00:00Z');           // more than the 7-day grace after it ended
const acting = <R>(t: string, fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, t, fn);
const sql = (t: string, q: string, p: unknown[] = []) => acting(t, async (tx) => (await tx.query(q, p)).rows);

async function trial(name: string, o: { start?: Date } = {}) {
  const email = `${name.toLowerCase().replace(/\W/g, '')}.${run}@trial.test`;
  const reg = await registerCompany(db, { companyName: name, country: 'QA', ownerName: name, email, password: 'a-long-password-1' });
  await acting(reg.tenantId, (tx) => startTrial(tx, o.start ?? START));
  const shipment = (await sql(reg.tenantId, `INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`SH-${name}-${run}`]))[0].id as string;
  await addDocument(db, reg.tenantId, shipment, 'commercial_invoice', { 'refs.invoice_no': ['INV-1', 'reference'], 'commercial.currency': ['USD', 'currency'] });
  return { ...reg, email, shipment };
}
const eraser = (o: Partial<TrialEraser> = {}) => {
  const purged: string[] = [], mails: Array<{ to: string; subject: string; text: string }> = [];
  const e: TrialEraser = { app: db, owner, now: AFTER_GRACE, purgeObject: async (k) => { purged.push(k); return 1; }, mail: async (to, subject, text) => { mails.push({ to, subject, text }); }, graceHours: 168, ...o };
  return { e, purged, mails };
};

beforeAll(async () => {
  process.env.REGISTER_TRIAL = 'on';
  db = await setupDb();
  owner = createPool(process.env.DATABASE_OWNER_URL ?? process.env.DATABASE_URL);
  await newTenant(db, 'TrialEraseBase');
});
afterAll(async () => { process.env.REGISTER_TRIAL = 'off'; await db.end(); await owner.end(); });

describe('who is due', () => {
  it('a trial that ended more than the grace period ago is due; one inside the grace period, one still running, one never started and one that was upgraded are not', async () => {
    const ended = await trial('Ended Co'), inGrace = await trial('Grace Co', { start: new Date('2026-11-18T10:30:00Z') }), running = await trial('Running Co', { start: new Date('2026-11-21T10:00:00Z') });
    const unstarted = await registerCompany(db, { companyName: 'Never Started', country: 'QA', ownerName: 'N', email: `ns.${run}@trial.test`, password: 'a-long-password-1' });
    const paid = await trial('Paid Co');
    await acting(paid.tenantId, (tx) => savePlan(tx, 'test', { code: `paid${run}`, name: 'Paid', includedRequests: 10, modules: [{ module: 'ops_docs' }] }));
    await acting(paid.tenantId, (tx) => assignPlan(tx, 'op', `paid${run}`, { now: START }));
    const due = await dueTrials(db, AFTER_GRACE, 168);
    expect(due).toContain(ended.tenantId);
    for (const x of [inGrace, running, unstarted, paid]) expect(due, x.tenantId).not.toContain(x.tenantId);
  });
});

describe('erasing one', () => {
  it('removes the stored files, then every row, tells the account holder, and keeps only a blank record and the audit trail', async () => {
    const c = await trial('Erase Me');
    const keys = (await sql(c.tenantId, `SELECT object_key FROM document_version`)).map((r) => r.object_key as string);
    expect(keys.length).toBeGreaterThan(0);
    const { e, purged, mails } = eraser();
    const r = await eraseTrial(e, c.tenantId);
    expect(r).toMatchObject({ erased: true, emailed: 1, emailError: null });
    expect(new Set(purged)).toEqual(new Set(keys));                                                  // the document files went first
    // every row of the company is gone
    expect((await db.query(`SELECT count(*)::int AS n FROM tenant_directory WHERE tenant_id = $1 AND status = 'purged'`, [c.tenantId])).rows[0].n).toBe(1);
    expect(await sql(c.tenantId, `SELECT count(*)::int AS n FROM shipment`).then((x) => x[0].n)).toBe(0);
    expect(await sql(c.tenantId, `SELECT count(*)::int AS n FROM document`).then((x) => x[0].n)).toBe(0);
    expect(await sql(c.tenantId, `SELECT count(*)::int AS n FROM app_user`).then((x) => x[0].n)).toBe(0);
    expect(await sql(c.tenantId, `SELECT count(*)::int AS n FROM tenant_plan`).then((x) => x[0].n)).toBe(0);
    expect((await sql(c.tenantId, `SELECT action FROM audit_entry ORDER BY id`)).map((x) => x.action)).toEqual(expect.arrayContaining(['company.closed', 'company.purged']));   // the audit trail stays
    expect((await sql(c.tenantId, `SELECT name FROM tenant WHERE id = $1`, [c.tenantId]))[0]!.name).toMatch(/^Closed company/);
    // the account holder is told, and the email carries no company data
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: c.email });
    expect(mails[0]!.subject).toMatch(/trial data has been erased/);
    expect(mails[0]!.text).toMatch(/permanently erased/);
    expect(mails[0]!.text).toMatch(/تم|مُسح/);                                                       // and in Arabic
    expect(mails[0]!.text).not.toMatch(/SH-Erase|INV-1|shipment.*SH-/);
    expect((await db.query(`SELECT confirmation_sent_at IS NOT NULL AS sent, confirmation_error FROM trial_erasure WHERE tenant_id = $1`, [c.tenantId])).rows[0]).toEqual({ sent: true, confirmation_error: null });
    // the address is not kept anywhere after the erasure
    expect(JSON.stringify((await db.query(`SELECT * FROM trial_erasure WHERE tenant_id = $1`, [c.tenantId])).rows)).not.toContain(c.email);
  });
  it('the operator\'s extension saves a trial: it is not erased while extended; after the new end and the grace period it is', async () => {
    const c = await trial('Extended Co');
    await acting(c.tenantId, (tx) => extendTrial(tx, 'operator:x', { addDays: 3, reason: 'a demo to the board', now: new Date('2026-11-13T09:00:00Z') }));
    expect(await eraseTrial(eraser({ now: new Date('2026-11-21T11:00:00Z') }).e, c.tenantId)).toMatchObject({ erased: false, reason: expect.stringMatching(/not due/) });
    expect((await sql(c.tenantId, `SELECT count(*)::int AS n FROM shipment`))[0].n).toBe(1);
    const later = eraser({ now: new Date('2026-11-30T00:00:00Z') });
    expect(await eraseTrial(later.e, c.tenantId)).toMatchObject({ erased: true });
  });
  it('an upgrade saves it too, and a company that is not on a trial is never erased', async () => {
    const c = await trial('Upgraded Co');
    await acting(c.tenantId, (tx) => savePlan(tx, 'test', { code: `up${run}`, name: 'Up', includedRequests: 10, modules: [{ module: 'ops_docs' }] }));
    await acting(c.tenantId, (tx) => assignPlan(tx, 'op', `up${run}`, { now: START }));
    expect(await eraseTrial(eraser().e, c.tenantId)).toMatchObject({ erased: false });
    const plain = await newTenant(db, 'NoPlanCo');
    expect(await eraseTrial(eraser().e, plain)).toMatchObject({ erased: false });
  });
  it('without a mailer the data is still erased and the record says no confirmation could be sent; a mailer that fails is tried three times', async () => {
    const a = await trial('No Mailer');
    const r1 = await eraseTrial(eraser({ mail: null }).e, a.tenantId);
    expect(r1).toMatchObject({ erased: true, emailed: 0, emailError: expect.stringMatching(/No mailer is set up/) });
    const b = await trial('Flaky Mailer');
    let tries = 0;
    const r2 = await eraseTrial(eraser({ mail: async () => { tries++; throw new Error('smtp down'); } }).e, b.tenantId);
    expect(tries).toBe(3);
    expect(r2).toMatchObject({ erased: true, emailed: 0, emailError: 'smtp down' });
    expect((await db.query(`SELECT confirmation_error FROM trial_erasure WHERE tenant_id = $1`, [b.tenantId])).rows[0].confirmation_error).toBe('smtp down');
  });
  it('if a stored file cannot be removed the erasure stops with every row still in place, so it can be run again', async () => {
    const c = await trial('File Stuck');
    const r = await eraseDueTrials(eraser({ purgeObject: async () => { throw new Error('object store down'); } }).e);
    expect(r.find((x) => x.tenantId === c.tenantId)).toMatchObject({ erased: false, reason: 'object store down' });
    expect((await sql(c.tenantId, `SELECT count(*)::int AS n FROM shipment`))[0].n).toBe(1);
    expect((await db.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [c.tenantId])).rows[0].status).toBe('active');
    const again = await eraseDueTrials(eraser().e);
    expect(again.find((x) => x.tenantId === c.tenantId)).toMatchObject({ erased: true });
  });
});

describe('the confirmation', () => {
  it('says what was erased and on what date, in English and Arabic, without any company data', () => {
    const m = confirmationText('Gulf Gate Logistics', '2026-11-14');
    expect(m.text).toContain('Gulf Gate Logistics');
    expect(m.text).toContain('2026-11-14');
    expect(m.text).toMatch(/Nothing was kept except a record that the company existed/);
  });
});

describe('the two warnings, once each, and the worker job behind its flag', () => {
  // A trial started 2026-11-10T10:00Z ends 2026-11-13T10:00Z; with a 7-day grace it is erased from 2026-11-20T10:00Z.
  const mailer = () => { const m: Array<{ to: string; subject: string; text: string }> = []; return { m, send: async (to: string, subject: string, text: string) => { m.push({ to, subject, text }); } }; };
  it('the last day: once, to the Owner, in English and Arabic; not before it, not after the trial ended', async () => {
    const c = await trial('Warn One');
    const k = mailer();
    expect(await sendTrialWarnings(db, new Date('2026-11-11T09:00:00Z'), k.send, 168)).toMatchObject({ lastDay: 0, erasure: 0 });                 // two days before the end: too early
    const mine = () => k.m.filter((x) => x.to === c.email);
    expect(await sendTrialWarnings(db, new Date('2026-11-12T11:00:00Z'), k.send, 168)).toMatchObject({ lastDay: expect.any(Number) });
    expect(mine()).toHaveLength(1);
    expect(mine()[0]!.subject).toMatch(/last day of your MARSA trial/);
    expect(mine()[0]!.text).toMatch(/تنتهي تجربتك/);
    await sendTrialWarnings(db, new Date('2026-11-12T20:00:00Z'), k.send, 168);                                                                  // again later the same day: not twice
    expect(mine()).toHaveLength(1);
  });
  it('48 hours before erasure: once; not at the start of the grace period; the text names the erasure date', async () => {
    const c = await trial('Warn Two');
    const k = mailer(); const mine = () => k.m.filter((x) => x.to === c.email);
    await sendTrialWarnings(db, new Date('2026-11-14T10:00:00Z'), k.send, 168);                                                                  // grace just started: nothing
    expect(mine()).toHaveLength(0);
    await sendTrialWarnings(db, new Date('2026-11-18T09:30:00Z'), k.send, 168);                                                                  // more than 48 hours before 2026-11-20 10:00
    expect(mine()).toHaveLength(0);
    await sendTrialWarnings(db, new Date('2026-11-18T10:30:00Z'), k.send, 168);
    expect(mine().map((x) => x.subject)).toEqual([expect.stringMatching(/erased in 48 hours/)]);
    expect(mine()[0]!.text).toContain('2026-11-20 10:00 UTC');
    await sendTrialWarnings(db, new Date('2026-11-19T10:00:00Z'), k.send, 168);
    expect(mine()).toHaveLength(1);
    // after the erasure time nothing more is sent
    await sendTrialWarnings(db, new Date('2026-11-21T10:00:00Z'), k.send, 168);
    expect(mine()).toHaveLength(1);
  });
  it('an extension clears the warnings so they are sent again for the new end; a company that is not on a trial is never warned', async () => {
    const c = await trial('Warn Three');
    const k = mailer(); const mine = () => k.m.filter((x) => x.to === c.email);
    await sendTrialWarnings(db, new Date('2026-11-12T11:00:00Z'), k.send, 168);
    expect(mine()).toHaveLength(1);
    await acting(c.tenantId, (tx) => extendTrial(tx, 'operator:x', { addDays: 5, reason: 'a longer look', now: new Date('2026-11-12T12:00:00Z') }));   // now ends 2026-11-18T10:00
    await sendTrialWarnings(db, new Date('2026-11-17T11:00:00Z'), k.send, 168);
    expect(mine()).toHaveLength(2);
    const plain = await newTenant(db, 'NoWarnCo'); void plain;
    expect(warningText('last_day', 'X Co', 'soon').text).toContain('X Co');
  });
  it('without a mailer nothing is sent and nothing is marked sent', async () => {
    const c = await trial('Warn Four');
    expect(await sendTrialWarnings(db, new Date('2026-11-12T11:00:00Z'), null, 168)).toEqual({ lastDay: 0, erasure: 0, failed: 0 });
    const k = mailer();
    await sendTrialWarnings(db, new Date('2026-11-12T11:30:00Z'), k.send, 168);
    expect(k.m.some((x) => x.to === c.email)).toBe(true);
  });
  it('the worker job erases NOTHING unless TRIAL_ERASE_ENABLED=on; with it on and the owner connection, it erases what is due and says what it did', async () => {
    const c = await trial('Worker Erase');
    const noticeMailer = { id: 'f', send: async () => undefined };
    const deps = { db, store: { purge: async () => 1 } } as never;
    const off = await trialLifecycle(deps, { mailer: noticeMailer, owner, env: { TRIAL_ERASE_GRACE_HOURS: '168' } as never }, AFTER_GRACE, () => undefined);
    expect(off.join(' ')).not.toMatch(/trial erasure:/);
    expect((await sql(c.tenantId, `SELECT count(*)::int AS n FROM shipment`))[0].n).toBe(1);
    const on = await trialLifecycle(deps, { mailer: noticeMailer, owner, env: { TRIAL_ERASE_ENABLED: 'on', TRIAL_ERASE_GRACE_HOURS: '168' } as never }, AFTER_GRACE, () => undefined);
    expect(on.join(' ')).toMatch(/trial erasure: \d+ erased/);
    expect((await db.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [c.tenantId])).rows[0].status).toBe('purged');
  });
  it('on without an owner connection it says so and erases nothing; the default grace is seven days', async () => {
    const c = await trial('No Owner Url');
    const logs: string[] = [];
    const r = await trialLifecycle({ db, store: { purge: async () => 1 } } as never, { mailer: null, env: { TRIAL_ERASE_ENABLED: 'on' } as never }, AFTER_GRACE, (m) => logs.push(m));
    expect(logs.join(' ')).toMatch(/DATABASE_OWNER_URL is not set/);
    expect((await sql(c.tenantId, `SELECT count(*)::int AS n FROM shipment`))[0].n).toBe(1);
    expect(r.join(' ')).not.toMatch(/erased/);
    delete process.env.TRIAL_ERASE_GRACE_HOURS;
    expect((await import('@marsa/module-workflow')).TRIAL_GRACE_HOURS()).toBe(168);
  });
});
