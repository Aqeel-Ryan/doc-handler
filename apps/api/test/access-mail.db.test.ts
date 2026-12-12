// ROUND 7.1 (decision 74), W3 fixes: after the end date, while suspended and before the start, MARSA reads no mailbox from the provider, by ANY route (the live inbox, a mail fetched again,
// an attachment, Aqeel's fetch), and the mail provider's sign-in (GET start and callback, which make a mailbox connection) is refused like any change. Stored RFQ data still works.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertMailReadable, MailAccessEnded } from '@spot/mail';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, ownerDb } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { call, company, ins, rfq, server, type Who } from './access-walk.kit.ts';
import { loadMailAttachment } from '../src/modules/rfqs/attachment-view.ts';

let http: Server, T = '', sara: Who, box = '';
let providerReads = 0;
const port = { folders: async () => { providerReads++; return [{ id: 'INBOX', name: 'Inbox', kind: 'inbox', unread: 0, total: 0, parentId: null, custom: false }]; }, list: async () => { providerReads++; return { items: [], next: null }; } };
const setPeriod = (start: string, end: string, suspended = false) => withTenant(ownerDb(), T, (tx) => tx.query(
  `INSERT INTO company_access (tenant_id, access_start, access_end, suspended) VALUES (app_current_tenant(), $1::date, $2::date, $3) ON CONFLICT (tenant_id) DO UPDATE SET access_start = $1::date, access_end = $2::date, suspended = $3`, [start, end, suspended]));
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  const deps = { db: appDb(), now: () => new Date(), inbox: { withPort: async (_db: unknown, _id: string, _o: unknown, f: (p: any, mb: any) => Promise<unknown>) => f(port, {}) }, fetchOriginal: async () => { providerReads++; return null; }, scanner: null };
  const app = await createApp(deps as never);
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer();
  server.base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  const a = await company('Access Mail Freight', 'access-mail.test', ['sara']);
  T = a.tenant; sara = a.who[1]!;
  box = await ins(T, 'mailbox', { user_id: sara.id, kind: 'personal', provider: 'imap', address: `box-${randomUUID().slice(0, 6)}@access-mail.test` });
  await appDb().query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [box, T]);
}, 180_000);
afterAll(async () => { http?.close(); await closeDbs(); });

const states: Array<[string, () => Promise<unknown>, number]> = [
  ['active', () => setPeriod(day(-30), day(100)), 200],
  ['ended (read only)', () => setPeriod(day(-100), day(-1)), 403],
  ['suspended', () => setPeriod(day(-30), day(100), true), 403],
  ['not started', () => setPeriod(day(5), day(100)), 403],
];

describe('the live inbox reads the provider only while the company is active', () => {
  for (const [name, set, want] of states) {
    it(`${name}: GET /inbox/:id/folders and /messages answer ${want}`, async () => {
      await set();
      const before = providerReads;
      const f = await call('GET', `/inbox/${box}/folders`, sara);
      const m = await call('GET', `/inbox/${box}/messages`, sara);
      expect([f.status, m.status]).toEqual([want, want]);
      if (want === 403) {
        expect(f.json.error.code).toBe('access_read_only');
        expect(f.json.error.message).toMatch(/access/);
        expect(providerReads).toBe(before);   // the provider was never asked
      } else expect(providerReads).toBeGreaterThan(before);
    });
  }
  it('a mail fetched again and an attachment are refused the same way (no provider call)', async () => {
    await setPeriod(day(-100), day(-1));
    const before = providerReads;
    await expect(loadMailAttachment({ db: appDb(), now: () => new Date(), fetchOriginal: async () => { providerReads++; return null; } } as never, box, 'x', 'a.pdf')).rejects.toMatchObject({ response: { code: 'access_read_only' } });
    expect(providerReads).toBe(before);
    await expect(assertMailReadable(appDb(), box)).rejects.toBeInstanceOf(MailAccessEnded);
    await setPeriod(day(-30), day(100));
    await expect(assertMailReadable(appDb(), box)).resolves.toBeUndefined();
  });
  it('stored RFQ data still works in the read-only window (the RFQ page, the list)', async () => {
    const r = await rfq(T, sara.id);
    await setPeriod(day(-100), day(-1));
    expect((await call('GET', `/rfqs/${r.id}`, sara)).status).toBe(200);
    expect((await call('GET', '/rfqs', sara)).status).toBe(200);
  });
});

describe('the mail provider\'s sign-in is a change, even as a GET', () => {
  it('start and callback are refused with access_read_only when the company is not active, and are not refused for that reason when it is', async () => {
    for (const p of ['google', 'microsoft']) for (const leaf of ['start', 'callback']) {
      await setPeriod(day(-100), day(-1));
      const ended = await call('GET', `/mailboxes/${p}/${leaf}`, sara);
      expect(ended.status, `${p} ${leaf}`).toBe(403);
      expect(ended.json.error.code).toBe('access_read_only');
      await setPeriod(day(-30), day(100), true);
      expect((await call('GET', `/mailboxes/${p}/${leaf}`, sara)).json?.error?.code).toBe('access_read_only');
      await setPeriod(day(-30), day(100));
      expect((await call('GET', `/mailboxes/${p}/${leaf}`, sara)).json?.error?.code).not.toBe('access_read_only');
    }
  });
});
