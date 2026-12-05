// The approval engine over HTTP, with the FAKE send door (E2E_FAKE_SEND=1): nothing here talks to a mail server.
// The six-person walk (docs/plans/ROLES.md 7.5, 7.9 and section 5): only the manager a request is addressed to decides; not the coordinator, not another manager, not the Owner (an also-coordinator one included),
// not the Admin, not another company; a coordinator of another manager gets 404 on the RFQ. Approval never sends: the person presses Send.
const hadFake = process.env.E2E_FAKE_SEND;
process.env.E2E_FAKE_SEND = '1';
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { setPdfRendererForTests } from '@spot/quoting/pdf';
import { MemoryObjectStore } from '@spot/storage';
import { appDb, closeDbs, ownerDb, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { fakeOutbox } from '../src/modules/send/doors.ts';
import { call, company, must, PW, q, server, signIn, type Who } from './access-walk.kit.ts';

let A = '', B = '';
let owner: Who, admin: Who, sara: Who, omar: Who, mina: Who, mario: Who, bCoord: Who, bManager: Who, bAdmin: Who;
const CUSTOMER_MAIL = 'quillon@zebrafinch-approvals.test';
const form = () => ({
  customer: { name: 'Zebrafinch Approvals Company', email: CUSTOMER_MAIL, contactName: 'Quillon' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form',
});
async function rfqFor(who: Who, scopeTenant = A): Promise<string> {
  const id = (await call('POST', '/rfqs', who, form())).json.id as string;
  await must(call('POST', `/rfqs/${id}/customer-address/confirm`, who));
  await q(scopeTenant, `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Secret Partner'], 'USD', 1000, true, true, '2099-01-01', 20, 'direct')`, [id]);
  await q(scopeTenant, `UPDATE rfq SET chosen_option_id = (SELECT id FROM quote_option WHERE rfq_id = $1), stage = 'quote' WHERE id = $1`, [id]);
  return id;
}
const draft = (id: string, who: Who, marginPct: number, extra: Record<string, unknown> = {}) => call('POST', `/rfqs/${id}/quotation`, who, { marginPct, language: 'en', showRouting: false, ...extra });
const send = (id: string, d: { messageId: string; draft: { hash: string } }, who: Who) => call('POST', `/rfqs/${id}/messages/${d.messageId}/send`, who, { content_hash: d.draft.hash });
const pendingId = async (id: string, kind = 'markup') => (await q<{ id: string }>(A, `SELECT id FROM approval_request WHERE rfq_id = $1 AND kind = $2 AND status = 'pending'`, [id, kind]))[0]!.id;
const decide = (id: string, aid: string, who: Who, what: 'approve' | 'decline', body: unknown = {}, headers: Record<string, string> = {}) => call('POST', `/rfqs/${id}/approvals/${aid}/${what}`, who, body, headers);

beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), files: { store: new MemoryObjectStore(), scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server.base = `http://127.0.0.1:${(app.getHttpServer() as Server).address() && ((app.getHttpServer() as Server).address() as { port: number }).port}`;
  // company A: the Owner (also a coordinator: the strongest case for "cannot approve"), Sara (Mina's coordinator), Omar (Mario's), two managers, the Admin
  const a = await company('Approvals Freight', 'approvals-a.test', ['sara', 'omar'], { manager: 'mina' });
  A = a.tenant; owner = a.who[0]!; sara = a.who[1]!; omar = a.who[2]!; admin = a.admin; mina = a.manager!;
  const inv = await inviteVia(appDb(), A, 'mario@approvals-a.test', 'manager');
  await acceptInvite(appDb(), inv.token, 'Mario Manager', PW);
  mario = await signIn('mario@approvals-a.test');
  await must(call('PUT', `/team/users/${omar.id}/manager`, admin, { managerId: mario.id }));
  // company B
  const b = await company('Approvals Other Freight', 'approvals-b.test', ['bea'], { manager: 'bob' });
  B = b.tenant; bCoord = b.who[1]!; bManager = b.manager!; bAdmin = b.admin;
  // the Owner's policy: ask for approval of a markup below the minimum
  await must(call('PATCH', '/settings/policy', owner, { approvalMarkupPolicy: 'below_minimum', minMarginPct: { FCL: 10 }, approvalWaitHours: 4 }));
  for (const [who, email] of [[sara, 'sara@approvals-a.test']] as const) await q(A, `INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2, true)`, [who.id, email]);
}, 180_000);
afterAll(async () => {
  if (hadFake === undefined) delete process.env.E2E_FAKE_SEND; else process.env.E2E_FAKE_SEND = hadFake;
  setPdfRendererForTests(null);
  for (const t of [A, B]) if (t) for (const table of ['partner_route', 'rfq_lane', 'company_port_alias']) await q(t, `DELETE FROM ${table}`).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

describe('a markup below the minimum waits for the manager, and approval never sends', () => {
  let id = '', d: any;
  it('the draft is prepared, the send is blocked with the manager\'s name, and nothing leaves', async () => {
    id = await rfqFor(sara);
    const ok = await draft(id, sara, 10);   // at the minimum: no request
    expect(ok.status).toBe(200); expect(ok.json.approval.needs).toEqual([]);
    const r = await draft(id, sara, 6);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    d = r.json;
    expect(d.approval).toMatchObject({ blocked: true, waitingFor: 'mina Manager', needs: [{ kind: 'markup', status: 'pending', code: 'markup_below_minimum' }] });
    expect(d.draft.approval).toMatchObject({ blocked: true, code: 'waiting_for_approval' });
    expect(d.draft.body + d.draft.subject).not.toMatch(/approv|markup|margin|1000|Secret Partner/i);   // nothing about this reaches the customer
    fakeOutbox.mails.length = 0;
    const s = await send(id, d, sara);
    expect(s.status).toBe(409); expect(s.json.error.code).toBe('waiting_for_approval');
    expect(s.json.error.message).toBe('Waiting for approval by {name}.'); expect(s.json.error.params.name).toBe('mina Manager');
    expect(fakeOutbox.mails).toHaveLength(0);
    // the manager was alerted, once
    const alerts = (await call('GET', '/alerts', mina)).json.items as Array<{ kind: string; text: string; rfqId: string }>;
    expect(alerts.filter((x) => x.kind === 'approval_needed' && x.rfqId === id)).toHaveLength(1);
    expect(alerts.find((x) => x.kind === 'approval_needed')!.text).toMatch(/^RFQ-\S+ needs your approval: markup\.$/);
  });

  it('who may read the approvals: the coordinator and their manager; nobody else (404)', async () => {
    for (const who of [sara, mina]) expect((await call('GET', `/rfqs/${id}/approvals`, who)).status).toBe(200);
    for (const who of [omar, mario, bCoord, bManager]) expect((await call('GET', `/rfqs/${id}/approvals`, who)).status, 'a reader who may not see the RFQ').toBe(404);
    for (const who of [owner, admin, bAdmin]) expect([403, 404]).toContain((await call('GET', `/rfqs/${id}/approvals`, who)).status);
    // the manager reads the RFQ, with cost and markup, and changes nothing
    expect((await call('GET', `/rfqs/${id}`, mina)).status).toBe(200);
    const view = (await call('GET', `/rfqs/${id}/quotation`, mina)).json;
    expect(view.quotation).toMatchObject({ cost: 1000, marginPct: 6 });
    expect((await call('PATCH', `/rfqs/${id}`, mina, { goods: 'Other' })).status).toBe(403);
    expect((await call('POST', `/rfqs/${id}/claim`, mina)).status).toBe(403);
    expect((await send(id, d, mina)).status).toBe(403);
    expect((await call('GET', `/rfqs/${id}/approvals`, mina)).json.requests[0]).toMatchObject({ kind: 'markup', status: 'pending', canDecide: true });
    // the manager's board marks it (navigation only); the coordinator's board has no such field
    expect(((await call('GET', '/rfqs', mina)).json.items as Array<{ id: string; waitingForMyApproval?: boolean }>).find((i) => i.id === id)).toMatchObject({ waitingForMyApproval: true });
    expect(((await call('GET', '/rfqs', sara)).json.items as Array<Record<string, unknown>>).every((i) => !('waitingForMyApproval' in i))).toBe(true);
    expect((await call('GET', `/rfqs/${id}/approvals`, sara)).json.requests[0]).toMatchObject({ canDecide: false });
  });

  it('only the assigned manager decides: not the coordinator, not another manager, not the Owner, not the Admin, not another company', async () => {
    const aid = await pendingId(id);
    const before = await q(A, `SELECT status FROM approval_request WHERE id = $1`, [aid]);
    for (const [name, who] of [['the coordinator', sara], ['another coordinator', omar], ['the Owner (also a coordinator)', owner], ['the Admin', admin], ['another company\'s coordinator', bCoord], ['another company\'s Admin', bAdmin]] as const) {
      for (const what of ['approve', 'decline'] as const) expect((await decide(id, aid, who, what, what === 'decline' ? { reason: 'I will not allow this one.' } : {})).status, `${name} ${what}`).toBe(403);
    }
    // another manager (Mario, who manages Omar): the RFQ is not his to see; another company's manager: the same
    for (const [name, who] of [['another manager', mario], ['another company\'s manager', bManager]] as const) expect((await decide(id, aid, who, 'approve')).status, name).toBe(404);
    expect(await q(A, `SELECT status FROM approval_request WHERE id = $1`, [aid])).toEqual(before);
    // the right manager on the wrong RFQ (Omar's own, with Sara's request id): 404, nothing changes
    const omarsRfq = await rfqFor(omar);
    expect((await decide(omarsRfq, aid, mina, 'approve')).status).toBe(404);
    expect((await decide(omarsRfq, aid, mario, 'approve')).status).toBe(404);   // the request is not that RFQ's
    expect((await decide(id, '00000000-0000-0000-0000-000000000000', mina, 'approve')).status).toBe(404);
    expect((await decide(id, 'not-an-id', mina, 'approve')).status).toBe(404);
  });

  it('Aqeel never approves: a decision that carries an Aqeel card is refused, whoever sends it', async () => {
    const aid = await pendingId(id);
    const r = await decide(id, aid, mina, 'approve', {}, { 'x-aqeel-card': '11111111-1111-4111-8111-111111111111' });
    expect(r.status).toBe(403); expect(r.json.error.code).toBe('aqeel_cannot_approve');
    expect((await q(A, `SELECT status FROM approval_request WHERE id = $1`, [aid]))[0]!.status).toBe('pending');
  });

  it('a decline needs a reason of 10 to 500 characters; the decision changes nothing else; the coordinator sees it and the quotation stays blocked', async () => {
    const aid = await pendingId(id);
    for (const reason of ['', 'too short', 'x'.repeat(501)]) {
      const r = await decide(id, aid, mina, 'decline', { reason });
      expect(r.status).toBe(400); expect(r.json.error.code).toBe('reason_needed');
    }
    const quoteBefore = await q(A, `SELECT md5(x::text) AS h FROM customer_quote x WHERE rfq_id = $1 ORDER BY version`, [id]);
    const r = await decide(id, aid, mina, 'decline', { reason: 'Please go to at least eight percent.' });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.requests[0]).toMatchObject({ status: 'declined', reason: 'Please go to at least eight percent.' });
    expect(await q(A, `SELECT md5(x::text) AS h FROM customer_quote x WHERE rfq_id = $1 ORDER BY version`, [id])).toEqual(quoteBefore);
    expect((await decide(id, aid, mina, 'approve')).status).toBe(409);   // decided once
    const mine = (await call('GET', `/rfqs/${id}/approvals`, sara)).json;
    expect(mine).toMatchObject({ blocked: true, declined: true });
    expect(mine.requests[0]).toMatchObject({ status: 'declined', reason: 'Please go to at least eight percent.' });
    const s = await send(id, d, sara);
    expect(s.status).toBe(409); expect(s.json.error.message).toMatch(/declined/);
    const ask = await call('POST', `/rfqs/${id}/approvals/ask`, sara);
    expect(ask.status).toBe(409); expect(ask.json.error.code).toBe('declined_change_terms');
    const alerts = (await call('GET', '/alerts', sara)).json.items as Array<{ kind: string; text: string }>;
    expect(alerts.find((x) => x.kind === 'approval_decided')!.text).toMatch(/^RFQ-\S+: your manager declined the request\.$/);
  });

  it('changing the terms asks again; the approval of the new terms lets the person press Send, and only then does the mail go (once)', async () => {
    const r = await draft(id, sara, 7);
    expect(r.json.approval.needs[0]).toMatchObject({ status: 'pending' });
    const aid = await pendingId(id);
    expect(((await q(A, `SELECT status FROM approval_request WHERE rfq_id = $1 ORDER BY requested_at`, [id])) as Array<{ status: string }>).map((x) => x.status).filter((x) => x === 'pending')).toHaveLength(1);
    fakeOutbox.mails.length = 0;
    const approved = await decide(id, aid, mina, 'approve', { note: 'Fine for this customer.' });
    expect(approved.status, JSON.stringify(approved.json)).toBe(200);
    expect(approved.json.blocked).toBe(false);
    expect(fakeOutbox.mails).toHaveLength(0);   // approving sent nothing
    expect((await q(A, `SELECT status FROM rfq_message WHERE rfq_id = $1 AND kind = 'quotation' AND status IN ('sent', 'sending')`, [id]))).toEqual([]);
    expect((await send(id, r.json, omar)).status).toBe(404);   // not Omar's
    expect((await send(id, r.json, mina)).status).toBe(403);   // not the manager's
    const s = await send(id, r.json, sara);
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    expect(fakeOutbox.mails).toHaveLength(1);
    expect(((await call('GET', `/rfqs/${id}/timeline`, sara)).json.events as Array<{ kind: string }>).map((t) => t.kind)).toEqual(expect.arrayContaining(['approval.requested', 'approval.declined', 'approval.approved', 'message.sent']));
    const audit = await q<{ action: string }>(A, `SELECT action FROM audit_entry WHERE action LIKE 'approval.%' AND data->>'rfq' = $1 ORDER BY id`, [id]);
    expect(audit.map((x) => x.action)).toEqual(expect.arrayContaining(['approval.requested', 'approval.declined', 'approval.approved']));
  });
});

describe('a change after approval cancels it, wherever it was made', () => {
  it('an approved quotation changed in the database is asked about again at Send, and stays blocked', async () => {
    const id = await rfqFor(sara);
    const d = (await draft(id, sara, 5)).json;
    await decide(id, await pendingId(id), mina, 'approve');
    await q(A, `UPDATE customer_quote SET sell_amount = sell_amount + 5 WHERE rfq_id = $1`, [id]);
    fakeOutbox.mails.length = 0;
    const s = await send(id, d, sara);
    expect(s.status).toBe(409); expect(s.json.error.code).toBe('waiting_for_approval');
    expect(fakeOutbox.mails).toHaveLength(0);
    expect((await q<{ status: string; cancelled_why: string | null }>(A, `SELECT status, cancelled_why FROM approval_request WHERE rfq_id = $1 ORDER BY status`, [id])).map((r) => `${r.status}:${r.cancelled_why}`)).toEqual(['cancelled:terms changed', 'pending:null']);
    // the manager reading the old request now sees it cancelled, and the decision route says so
    expect((await decide(id, (await q<{ id: string }>(A, `SELECT id FROM approval_request WHERE rfq_id = $1 AND status = 'cancelled'`, [id]))[0]!.id, mina, 'approve')).status).toBe(409);
  });
});

describe('the manager removed, changed, or Managers switched off', () => {
  it('a pending request follows the manager: moved when changed (one new alert), cancelled when removed or when Managers is switched off, and the coordinator then sends under the no-manager rules', async () => {
    const id = await rfqFor(sara);
    const d = (await draft(id, sara, 4)).json;
    expect((await q(A, `SELECT 1 FROM approval_request WHERE rfq_id = $1 AND status = 'pending'`, [id])).length).toBe(1);
    await must(call('PUT', `/team/users/${sara.id}/manager`, admin, { managerId: mario.id }));   // changed by the Admin
    expect((await q<{ manager_id: string }>(A, `SELECT manager_id FROM approval_request WHERE rfq_id = $1 AND status = 'pending'`, [id]))[0]!.manager_id).toBe(mario.id);
    expect(((await call('GET', '/alerts', mario)).json.items as Array<{ kind: string; rfqId: string }>).filter((x) => x.kind === 'approval_needed' && x.rfqId === id)).toHaveLength(1);
    expect((await decide(id, await pendingId(id), mina, 'approve')).status).toBe(404);   // the old manager no longer sees this RFQ at all
    await must(call('PUT', `/team/users/${sara.id}/manager`, admin, { managerId: null }));   // removed
    expect((await q<{ status: string; cancelled_why: string }>(A, `SELECT status, cancelled_why FROM approval_request WHERE rfq_id = $1`, [id]))[0]).toMatchObject({ status: 'cancelled', cancelled_why: 'manager removed' });
    const s = await send(id, d, sara);
    expect(s.json.error?.code).not.toBe('waiting_for_approval');   // under the no-manager rules the quotation is not held by an approval
    // Managers switched off: the same for a coordinator who still has a manager
    await must(call('PUT', `/team/users/${sara.id}/manager`, admin, { managerId: mina.id }));
    const id2 = await rfqFor(sara);
    await draft(id2, sara, 4);
    await must(call('PATCH', '/settings/system', admin, { managersEnabled: false }));
    expect((await q<{ status: string; cancelled_why: string }>(A, `SELECT status, cancelled_why FROM approval_request WHERE rfq_id = $1`, [id2]))[0]).toMatchObject({ status: 'cancelled', cancelled_why: 'managers switched off' });
    expect((await call('GET', `/rfqs/${id2}`, mina)).status).toBe(404);   // with Managers off the manager sees nothing
    await must(call('PATCH', '/settings/system', admin, { managersEnabled: true }));
  });
});
