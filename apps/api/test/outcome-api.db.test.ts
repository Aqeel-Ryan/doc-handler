import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { pdfEngineAvailable } from '@spot/quoting/pdf';
import { appDb, closeDbs, makeRfq, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

// Round 5, after sending: the outcome of an RFQ, the hand-over sheet and the archive, through the API.
const PW = 'correct-horse-battery';
let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string; id: string };
let owner: Who, sara: Who, omar: Who;
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function raw(method: string, path: string, who?: Who, body?: unknown) {
  return fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
}
async function call(method: string, path: string, who?: Who, body?: unknown) {
  const r = await raw(method, path, who, body);
  const t = await r.text();
  return { status: r.status, json: t && r.headers.get('content-type')?.includes('json') ? JSON.parse(t) : null, text: t, headers: r.headers };
}
async function signIn(email: string): Promise<Who> {
  const si = await fetch(base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '', id: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const rfq = (assignee: string | null, createdBy: string | null = null) => withTenant(appDb(), tenant, (tx) => makeRfq(tx, { assignee, createdBy }));

beforeAll(async () => {
  const app = await createApp({ db: appDb(), now: () => new Date() });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Outcome Freight', country: 'QA', ownerEmail: 'owner@outcome.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@outcome.test');
  for (const [email, name, key] of [['sara@outcome.test', 'Sara Coordinator', 'sara'], ['omar@outcome.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM rfq_lane`); }).catch(() => undefined);
  await closeDbs();
});

describe('outcome, hand-over and archive over HTTP', () => {
  it('an RFQ the person may not see is 404 on every route; one they may see but not edit is 403', async () => {
    const hidden = await rfq(sara.id);
    for (const [m, p, b] of [['GET', 'outcome'], ['POST', 'outcome', { outcome: 'won' }], ['POST', 'pause', {}], ['POST', 'resume'], ['POST', 'reopen', {}], ['GET', 'handover/operations.csv'], ['GET', 'handover/accounts.pdf'], ['GET', 'booking']] as const) {
      expect((await call(m, `/rfqs/${hidden}/${p}`, omar, b)).status, `${m} ${p}`).toBe(404);
    }
    expect((await call('GET', '/rfqs/not-an-id/outcome', omar)).status).toBe(404);
    const readable = await rfq(sara.id, omar.id);            // omar made it (he may read it) but sara has it
    expect((await call('GET', `/rfqs/${readable}/outcome`, omar)).json.canEdit).toBe(false);
    expect((await call('POST', `/rfqs/${readable}/outcome`, omar, { outcome: 'lost', reason_code: 'price' })).status).toBe(403);
    expect((await call('POST', `/rfqs/${readable}/pause`, omar, {})).status).toBe(403);
    expect((await call('GET', `/rfqs/${readable}/handover/operations.csv`, omar)).status).toBe(409);   // may see it, but it was not won
  });

  it('lost needs a reason; reopen; won; the hand-over sheet is 409 until won; PDF and CSV for a won RFQ', async () => {
    const id = await rfq(sara.id);
    expect((await call('GET', `/rfqs/${id}/handover/operations.csv`, sara)).status).toBe(409);
    expect((await call('GET', `/rfqs/${id}/handover/accounts.pdf`, sara)).status).toBe(409);
    expect((await call('GET', `/rfqs/${id}/handover.csv`, sara)).status).toBe(404);   // the single sheet of the earlier rounds is gone: two documents replace it
    expect((await call('POST', `/rfqs/${id}/outcome`, sara, { outcome: 'lost' })).status).toBe(400);
    expect((await call('POST', `/rfqs/${id}/outcome`, sara, { outcome: 'lost', reason_code: 'nonsense' })).status).toBe(400);
    const lost = await call('POST', `/rfqs/${id}/outcome`, sara, { outcome: 'lost', reason_code: 'price', reason_note: 'Too dear' });
    expect(lost.status).toBe(200);
    expect(lost.json).toMatchObject({ status: 'lost', outcome: 'lost' });
    const st = (await call('GET', `/rfqs/${id}/outcome`, sara)).json;
    expect(st).toMatchObject({ status: 'lost', canEdit: true, handoverAvailable: false });
    expect(st.current).toMatchObject({ reasonCode: 'price', reasonNote: 'Too dear' });
    expect(st.reasons).toHaveLength(8);
    expect((await call('POST', `/rfqs/${id}/outcome`, sara, { outcome: 'won' })).status).toBe(409);
    expect((await call('POST', `/rfqs/${id}/reopen`, sara, { note: 'They came back' })).json).toMatchObject({ status: 'open' });
    expect((await call('POST', `/rfqs/${id}/outcome`, sara, { outcome: 'won' })).status).toBe(200);
    // won, but no booking confirmation was sent yet: nothing to hand over
    const early = await call('GET', `/rfqs/${id}/handover/operations.csv`, sara);
    expect(early.status).toBe(409); expect(early.json.error.code).toBe('booking_not_confirmed');
    // a booking confirmation was sent (here by SQL: the Send route is proved in booking-api.db.test.ts)
    await withTenant(appDb(), tenant, async (tx) => {
      const p = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), 'Handover Lines', 'handover lines', 'shipping_line', 'CN', ARRAY['rates@handover.example'], 'en', 'test') RETURNING id`)).rows[0].id as string;
      await tx.query(`INSERT INTO booking_leg (tenant_id, rfq_id, partner_id, confirmed_at, confirmed_by, confirmed_how) VALUES (app_current_tenant(), $1, $2, now(), $3, 'by_hand')`, [id, p, sara.id]);
    });
    for (const kind of ['operations', 'accounts']) {
      const csv = await raw('GET', `/rfqs/${id}/handover/${kind}.csv`, sara);
      expect(csv.status).toBe(200);
      expect(csv.headers.get('content-type')).toContain('text/csv');
      const bytes = Buffer.from(await csv.arrayBuffer());
      expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);   // the byte order mark Excel needs for Arabic
      expect(bytes.toString('utf8')).toContain('Internal: do not send to the customer');
      const pdf = await raw('GET', `/rfqs/${id}/handover/${kind}.pdf`, sara);
      if (await pdfEngineAvailable()) { expect(pdf.status).toBe(200); expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString()).toBe('%PDF'); } else expect(pdf.status).toBe(503);
    }
    const tlDoc = await withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 AND kind LIKE 'handover.%' ORDER BY id`, [id])).rows.map((r) => r.kind));
    expect(tlDoc).toContain('handover.operations'); expect(tlDoc).toContain('handover.accounts');
    // the hand-over was made: reopening a won RFQ is allowed and the timeline says so
    await call('POST', `/rfqs/${id}/reopen`, sara, {});
    const tl = await withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.reopened' ORDER BY id DESC LIMIT 1`, [id])).rows[0]);
    expect(tl.data.handover_made).toBe(true);
  });

  it('pause, resume, cancel', async () => {
    const id = await rfq(sara.id);
    expect((await call('POST', `/rfqs/${id}/pause`, sara, { reason: 'Customer on holiday' })).json).toMatchObject({ status: 'paused' });
    expect((await call('GET', `/rfqs/${id}/outcome`, sara)).json).toMatchObject({ status: 'paused', pauseReason: 'Customer on holiday' });
    expect((await call('POST', `/rfqs/${id}/resume`, sara)).json).toMatchObject({ status: 'open' });
    expect((await call('POST', `/rfqs/${id}/resume`, sara)).status).toBe(409);
    expect((await call('POST', `/rfqs/${id}/outcome`, sara, { outcome: 'cancelled', reason_code: 'customer_cancelled' })).json).toMatchObject({ status: 'cancelled' });
  });

  it('the archive lists only what the person may see; stats follow the same rule', async () => {
    const mine = await rfq(sara.id);
    await call('POST', `/rfqs/${mine}/outcome`, sara, { outcome: 'lost', reason_code: 'competitor' });
    const names = async (who: Who, q = '') => ((await call('GET', `/archive${q}`, who)).json.items as Array<{ id: string }>).map((i) => i.id);
    expect(await names(sara)).toContain(mine);
    expect(await names(owner)).not.toContain(mine);   // nobody sees all: the Owner has no archive (they read aggregate reports)
    expect(await names(omar)).not.toContain(mine);
    expect(await names(sara, '?status=lost')).toContain(mine);
    expect(await names(sara, '?status=won')).not.toContain(mine);
    const s = (await call('GET', '/archive/stats', sara)).json;
    expect(s.winRate.lost).toBeGreaterThanOrEqual(1);
    expect(s.lostReasons.find((r: { code: string }) => r.code === 'competitor')).toBeTruthy();
    const so = (await call('GET', '/archive/stats', omar)).json;
    expect(so.lostReasons.find((r: { code: string }) => r.code === 'competitor')).toBeFalsy();
    expect((await call('GET', '/archive', undefined)).status).toBe(401);
  });
});
