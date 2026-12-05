import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDb, closeDbs } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { call, company, q, rfq, server, type Who } from './access-walk.kit.ts';

// The Owner's report route: only the Owner; aggregates only; the Owner who is also a coordinator reads it as the Owner; nobody of another company reads this company's numbers.
let A = '', B = '';
let owner: Who, admin: Who, sara: Who, mina: Who, bOwner: Who;
beforeAll(async () => {
  const app = await createApp({ db: appDb(), now: () => new Date() });
  await app.listen(0, '127.0.0.1');
  server.base = `http://127.0.0.1:${((app.getHttpServer() as Server).address() as { port: number }).port}`;
  const a = await company('Reports Freight', 'reports-a.test', ['sara'], { manager: 'mina' });
  A = a.tenant; owner = a.who[0]!; sara = a.who[1]!; admin = a.admin; mina = a.manager!;
  const b = await company('Reports Other Freight', 'reports-b.test', ['bea']);
  B = b.tenant; bOwner = b.who[0]!;
  const mine = await rfq(A, sara.id, { customer_id: null });
  await q(A, `UPDATE rfq SET status = 'won', closed_at = now() WHERE id = $1`, [mine.id]);
  await rfq(B, b.who[1]!.id); await rfq(B, b.who[1]!.id);
}, 120_000);
afterAll(async () => { for (const t of [A, B]) if (t) for (const table of ['partner_route', 'rfq_lane', 'company_port_alias']) await q(t, `DELETE FROM ${table}`).catch(() => undefined); await closeDbs(); });

describe('GET /reports', () => {
  it('is the Owner\'s alone: coordinators, the Manager and the Admin get 403, whatever the query', async () => {
    for (const who of [sara, mina, admin]) {
      for (const path of ['/reports', '/reports?from=2026-01-01&to=2026-01-31', '/reports?from=bad']) expect((await call('GET', path, who)).status, path).toBe(403);
    }
  });
  it('the Owner (also a coordinator) reads aggregates for the default 30 days and for a range; a bad range is a plain 400', async () => {
    const r = await call('GET', '/reports', owner);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ hours: 'working_and_calendar', range: { timezone: expect.any(String) } });
    expect(r.json.total.handled).toBe(1);   // this company's one RFQ; the other company's two are not counted
    expect(r.json.people.map((p: { name: string }) => p.name)).toContain('sara Coordinator');
    expect(JSON.stringify(r.json)).not.toMatch(/RFQ-\d{4}-/);
    expect((await call('GET', '/reports?from=2020-01-01&to=2020-01-31', owner)).json.total.handled).toBe(0);
    const bad = await call('GET', '/reports?from=2026-02-01&to=2026-01-01', owner);
    expect(bad.status).toBe(400); expect(bad.json.error.code).toBe('invalid_range');
    expect((await call('GET', '/reports')).status).toBe(401);
  });
  it('another company\'s Owner reads only their own company', async () => {
    const r = await call('GET', '/reports', bOwner);
    expect(r.json.total.handled).toBe(2);
    expect(r.json.people.map((p: { name: string }) => p.name)).not.toContain('sara Coordinator');
  });
});
