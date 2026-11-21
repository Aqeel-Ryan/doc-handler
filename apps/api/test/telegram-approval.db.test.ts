import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LinkedPerson } from '@marsa/channels';
import { createPool, withTenant, type Db } from '@marsa/db';
import { jobMessageHash } from '@marsa/module-workflow';
import { chatRequest, draftApprovalHook, SEND_JOB_MESSAGE, type SendJobMessage } from '../src/modules/whatsapp/draft-approval.ts';
import { newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Two-step approval of a drafted customer message from Telegram. Step 1 shows the exact text; step 2 (only if that step is still open, by the same person, and the draft is unchanged) sends it
 * THROUGH THE SEND ROUTE, which makes the ApprovalGate approval for that hash. The hook itself never sends, claims or marks anything.
 */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, realSend: SendJobMessage;
let owner: { id: string; email: string }, viewer: { id: string; email: string }, other: { id: string; email: string };
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const person = (id: string, email: string, role: LinkedPerson['role'] = 'owner'): LinkedPerson => ({ personChannelId: randomUUID(), kind: 'telegram', address: '123456', userId: id, tenantId: T, role, scope: 'all', department: null, functions: [], capabilities: [], displayName: 'P', email, timezone: null, previousInboundAt: null });
const run = randomUUID().slice(0, 6);
let seq = 0;
async function draft(o: { kind?: string; to?: string[]; body?: string; status?: string } = {}) {
  const job = await sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, customer_email, assignee_user_id) VALUES (app_current_tenant(), $1, 'sales', 's', 'test', 'Argus', 'buyer@argus.example', $2) RETURNING id`, [`J-TG-${run}-${++seq}`, owner.id])).rows[0].id as string);
  const id = await sql(async (t) => (await t.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 'automation') RETURNING id`, [job, o.kind ?? 'status_update', o.to ?? ['buyer@argus.example'], 'Update on your shipment', o.body ?? 'Your cargo is at the port.'])).rows[0].id as string);
  if (o.status) await sql((t) => t.query(`UPDATE job_message SET status = $2 WHERE id = $1`, [id, o.status]));
  const row = await sql(async (t) => (await t.query(`SELECT to_addrs, cc_addrs, subject, body, channel, to_whatsapp FROM job_message WHERE id = $1`, [id])).rows[0]);
  return { id, job, hash: jobMessageHash(row) };
}
const text = (r: Awaited<ReturnType<ReturnType<typeof draftApprovalHook>>>) => (r ? r.map((o) => ('text' in o ? o.text : '')).join('\n') : '');
const buttons = (r: Awaited<ReturnType<ReturnType<typeof draftApprovalHook>>>) => (r?.[0] && r[0].kind === 'buttons' ? r[0].buttons : []);
const audits = (action: string) => sql(async (t) => (await t.query(`SELECT data FROM audit_entry WHERE action = $1 ORDER BY id`, [action])).rows.map((r) => r.data));

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'TgApprove');
  const deps = testDeps(db);
  api = await startApi(deps);
  realSend = api.app.get<SendJobMessage>(SEND_JOB_MESSAGE);
  owner = await newUser(db, T, 'owner'); viewer = await newUser(db, T, 'viewer'); other = await newUser(db, T, 'operations');
});
afterAll(async () => { await api.close(); await db.end(); });

describe('step 1 shows exactly what would be sent, and sends nothing', () => {
  it('the recipient, subject and text are shown with "Yes, send this" (carrying the hash) and "Cancel"', async () => {
    const d = await draft();
    const sent: unknown[] = [];
    const hook = draftApprovalHook(testDeps(db), async (...a) => { sent.push(a); return { status: 'sent' }; });
    const r = await hook(person(owner.id, owner.email), `d1:${d.id}`);
    expect(text(r)).toMatch(/Job: J-TG-.*\nTo: buyer@argus.example\nSubject: Update on your shipment\n\nYour cargo is at the port\./);
    expect(buttons(r)).toEqual([{ id: `d2:${d.id}:${d.hash.slice(0, 16)}`, title: 'Yes, send this' }, { id: `dx:${d.id}`, title: 'Cancel' }]);
    expect(sent).toEqual([]);
    expect(await sql(async (t) => (await t.query(`SELECT content_hash, finished_at FROM draft_approval_step WHERE job_message_id = $1`, [d.id])).rows)).toEqual([{ content_hash: d.hash, finished_at: null }]);
    expect((await audits('message.telegram_shown')).length).toBeGreaterThan(0);
  });
  it('only the two customer drafts can be approved this way; others, sent ones, or a draft that is not visible read as unavailable', async () => {
    const hook = draftApprovalHook(testDeps(db), async () => ({ status: 'sent' }));
    expect(text(await hook(person(owner.id, owner.email), `d1:${(await draft({ kind: 'customer_quote' })).id}`))).toMatch(/not available to approve here/);
    expect(text(await hook(person(owner.id, owner.email), `d1:${(await draft({ kind: 'rfq' })).id}`))).toMatch(/not available to approve here/);
    expect(text(await hook(person(owner.id, owner.email), `d1:${(await draft({ status: 'sent' })).id}`))).toMatch(/already sent/);
    expect(text(await hook(person(owner.id, owner.email), `d1:${randomUUID()}`))).toMatch(/not available to approve here/);
    const ok = await draft({ kind: 'payment_reminder' });
    expect(buttons(await hook(person(owner.id, owner.email), `d1:${ok.id}`))).toHaveLength(2);
  });
  it('a role that may not send is refused before anything is shown, and it is audited', async () => {
    const d = await draft();
    const r = await draftApprovalHook(testDeps(db), async () => ({ status: 'sent' }))(person(viewer.id, viewer.email, 'viewer'), `d1:${d.id}`);
    expect(text(r)).toMatch(/Your role does not allow sending/);
    expect(buttons(r)).toEqual([]);
    expect((await audits('message.telegram_refused')).some((x) => (x as { reason?: string }).reason === 'role')).toBe(true);
  });
  it('ids that are not step ids are not the hook\'s business (the tools answer them)', async () => {
    const hook = draftApprovalHook(testDeps(db), async () => ({ status: 'sent' }));
    expect(await hook(person(owner.id, owner.email), 'open:job:' + randomUUID())).toBeNull();
    expect(await hook(person(owner.id, owner.email), 'd1:not-a-uuid')).toBeNull();
    expect(await hook(person(owner.id, owner.email), 'd9:' + randomUUID())).toBeNull();
  });
});

describe('step 2 sends only what was shown, once, through the Send route as that person', () => {
  it('after step 1, "Yes, send this" calls the Send route with the hash and the person\'s identity; the step is used up', async () => {
    const d = await draft();
    const calls: Array<{ actor: string; method: string; id: string; body: unknown; role: string }> = [];
    const hook = draftApprovalHook(testDeps(db), async (req, id, body) => { calls.push({ actor: req.actor, method: req.method, id, body, role: req.session!.role }); return { status: 'sent', delivered_to: ['buyer@argus.example'], sandbox: false }; });
    const p = person(owner.id, owner.email);
    await hook(p, `d1:${d.id}`);
    const r = await hook(p, `d2:${d.id}:${d.hash.slice(0, 16)}`);
    expect(text(r)).toMatch(/^Sent to buyer@argus.example\. It is recorded on J-TG-/);
    expect(calls).toEqual([{ actor: `user:${owner.id}`, method: 'TELEGRAM', id: d.id, body: { content_hash: d.hash }, role: 'owner' }]);
    expect((await sql(async (t) => (await t.query(`SELECT outcome FROM draft_approval_step WHERE job_message_id = $1`, [d.id])).rows))).toEqual([{ outcome: 'sent' }]);
    // a second tap on the same button: no open step, nothing sent
    expect(text(await hook(p, `d2:${d.id}:${d.hash.slice(0, 16)}`))).toMatch(/no longer open/);
    expect(calls).toHaveLength(1);
    expect((await audits('message.telegram_approved')).length).toBeGreaterThan(0);
  });
  it('step 2 without step 1, by someone else, after 30 minutes, or with a hash that is not the one shown sends nothing', async () => {
    const d = await draft();
    const calls: unknown[] = [];
    const hook = draftApprovalHook(testDeps(db), async () => { calls.push(1); return { status: 'sent' }; });
    const p = person(owner.id, owner.email);
    expect(text(await hook(p, `d2:${d.id}:${d.hash.slice(0, 16)}`))).toMatch(/no longer open/);           // never shown
    await hook(p, `d1:${d.id}`);
    expect(text(await hook(person(other.id, other.email, 'operations'), `d2:${d.id}:${d.hash.slice(0, 16)}`))).toMatch(/no longer open/); // someone else
    expect(text(await hook(p, `d2:${d.id}:${'0'.repeat(16)}`))).toMatch(/changed after you read it/);       // not the hash shown
    await hook(p, `d1:${d.id}`);
    const ownerDb = createPool(process.env.DATABASE_OWNER_URL ?? process.env.DATABASE_URL);   // the app role may not rewrite when a step was shown
    try { await withTenant(ownerDb, T, (t) => t.query(`UPDATE draft_approval_step SET shown_at = now() - interval '31 minutes' WHERE job_message_id = $1 AND finished_at IS NULL`, [d.id])); } finally { await ownerDb.end(); }
    expect(text(await hook(p, `d2:${d.id}:${d.hash.slice(0, 16)}`))).toMatch(/no longer open/);              // too late
    expect(calls).toEqual([]);
  });
  it('if the draft changes after it was read, nothing is sent and the person is told to read it again', async () => {
    const d = await draft();
    const calls: unknown[] = [];
    const hook = draftApprovalHook(testDeps(db), async () => { calls.push(1); return { status: 'sent' }; });
    const p = person(owner.id, owner.email);
    await hook(p, `d1:${d.id}`);
    await sql((t) => t.query(`UPDATE job_message SET body = 'Your cargo is lost.' WHERE id = $1`, [d.id]));
    expect(text(await hook(p, `d2:${d.id}:${d.hash.slice(0, 16)}`))).toMatch(/draft changed after you read it/);
    expect(calls).toEqual([]);
    expect((await audits('message.telegram_refused')).some((x) => (x as { reason?: string }).reason === 'changed')).toBe(true);
  });
  it('Cancel closes the step, and a tap after it sends nothing', async () => {
    const d = await draft();
    const calls: unknown[] = [];
    const hook = draftApprovalHook(testDeps(db), async () => { calls.push(1); return { status: 'sent' }; });
    const p = person(owner.id, owner.email);
    await hook(p, `d1:${d.id}`);
    expect(text(await hook(p, `dx:${d.id}`))).toMatch(/Cancelled\. Nothing was sent/);
    expect(text(await hook(p, `d2:${d.id}:${d.hash.slice(0, 16)}`))).toMatch(/no longer open/);
    expect(calls).toEqual([]);
  });
  it('a refusal by the Send route (no mailbox, a Sandbox problem, a grant refused) is passed on in words, and nothing is marked sent', async () => {
    const d = await draft();
    const hook = draftApprovalHook(testDeps(db), async () => { throw Object.assign(new Error('Conflict'), { response: { message: 'Connect your mailbox first (Account → Your email).' } }); });
    const p = person(owner.id, owner.email);
    await hook(p, `d1:${d.id}`);
    expect(text(await hook(p, `d2:${d.id}:${d.hash.slice(0, 16)}`))).toBe('Nothing was sent: Connect your mailbox first (Account → Your email).');
    expect(await sql(async (t) => (await t.query(`SELECT status FROM job_message WHERE id = $1`, [d.id])).rows[0].status)).toBe('draft');
    expect((await sql(async (t) => (await t.query(`SELECT outcome FROM draft_approval_step WHERE job_message_id = $1`, [d.id])).rows))).toEqual([{ outcome: 'refused' }]);
  });
});

describe('through the real Send route', () => {
  it('without a connected mailbox the real route refuses, in words; the draft stays a draft and no approval was spent', async () => {
    const d = await draft();
    const hook = draftApprovalHook(testDeps(db), realSend);
    const p = person(owner.id, owner.email);
    await hook(p, `d1:${d.id}`);
    expect(text(await hook(p, `d2:${d.id}:${d.hash.slice(0, 16)}`))).toMatch(/Nothing was sent: Connect your mailbox first/);
    expect(await sql(async (t) => (await t.query(`SELECT status FROM job_message WHERE id = $1`, [d.id])).rows[0].status)).toBe('draft');
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM approval WHERE subject_id = $1`, [d.id])).rows[0].n))).toBe(0);
  });
  it('the request the hook builds is a person\'s: their role and scope, never a service login', () => {
    const r = chatRequest(person(owner.id, owner.email, 'sales_manager'));
    expect(r).toMatchObject({ tenantId: T, actor: `user:${owner.id}`, service: null, session: { userId: owner.id, role: 'sales_manager', scope: 'all' }, principal: { kind: 'user', role: 'sales_manager' } });
  });
});
