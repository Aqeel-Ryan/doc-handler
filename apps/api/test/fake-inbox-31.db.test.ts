// The browser tests' fake mail provider (E2E_FAKE_MAIL) does every round 3.1 action through the REAL routes, so the browser specs can use them: delete to Deleted Items and its undo, move,
// several at once, the person's own folders, the list's filters, order and search of the whole mailbox, download all. It changes no read state.
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appDb, closeDbs } from '../../../tools/dev/testkit.ts';
import { unzip } from '@spot/outcome';
import { createApp } from '../src/app.module.ts';
import { fakeComposeDeps, fakeInboxDeps, resetFakeInbox } from '../src/modules/inbox/fake-inbox.ts';
import { call, company, ins, q, server, type Who } from './access-walk.kit.ts';

let app: any, http: Server, sara: Who, box = '';
const saved = process.env.SPOT_RATE_LIMIT_SCALE;

beforeAll(async () => {
  process.env.SPOT_RATE_LIMIT_SCALE = '1000';
  app = await createApp({ db: appDb(), now: () => new Date(), scanner: { scan: async () => ({ clean: true }) }, inbox: fakeInboxDeps(), compose: fakeComposeDeps() });
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer();
  server.base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  const a = await company('Fake Parity', 'fake-parity.test', ['sara']);
  sara = a.who[1]!;
  box = await ins(a.tenant, 'mailbox', { user_id: sara.id, kind: 'personal', provider: 'imap', address: 'sara@e2e.test', mail_tier: 'manage' });
  await q(a.tenant, `INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant()) ON CONFLICT DO NOTHING`, [box]);
}, 120_000);
afterAll(async () => {
  http?.close();
  if (saved === undefined) delete process.env.SPOT_RATE_LIMIT_SCALE; else process.env.SPOT_RATE_LIMIT_SCALE = saved;
  await closeDbs();
});
beforeEach(() => resetFakeInbox());

describe('the fake provider does every new action', () => {
  const list = async (qs = '') => (await call('GET', `/inbox/${box}/messages${qs}`, sara)).json;

  it('delete, undo, move, several at once, folders; nothing becomes read', async () => {
    const before = (await list('?limit=50')).items as Array<{ id: string; read: boolean }>;
    const readBefore = new Map(before.map((m) => [m.id, m.read]));
    const del = await call('POST', `/inbox/${box}/messages/m-plain/delete`, sara);
    expect(del.json).toEqual({ ok: true, from: 'inbox', to: 'deleted', newId: 'm-plain' });
    expect((await call('POST', `/inbox/${box}/messages/m-plain/delete`, sara)).json.error.code).toBe('in_trash');
    expect((await list('?folder=deleted')).items.map((m: { id: string }) => m.id)).toEqual(['m-plain']);
    expect((await call('POST', `/inbox/${box}/messages/m-plain/move`, sara, { folderId: 'inbox' })).json).toMatchObject({ ok: true, from: 'deleted', to: 'inbox' });

    const f = (await call('POST', `/inbox/${box}/folders`, sara, { name: 'Customers' })).json.folder;
    expect(f).toMatchObject({ kind: 'other', custom: true, parentId: null });
    const sub = (await call('POST', `/inbox/${box}/folders`, sara, { name: 'Acme', parentId: f.id })).json.folder;
    const fs = (await call('GET', `/inbox/${box}/folders`, sara)).json.folders;
    expect(fs.find((x: { id: string }) => x.id === sub.id)).toMatchObject({ name: 'Customers / Acme', parentId: f.id, custom: true });
    expect(fs.find((x: { id: string }) => x.id === 'deleted')).toMatchObject({ kind: 'trash', custom: false });
    expect((await call('DELETE', `/inbox/${box}/folders/inbox`, sara)).json.error.code).toBe('default_folder');

    const bulk = await call('POST', `/inbox/${box}/bulk`, sara, { ids: ['m-read', 'nope', 'm-flag'], action: 'move', folderId: sub.id });
    expect(bulk.json.results).toEqual([{ id: 'm-read', ok: true, from: 'inbox', to: sub.id, newId: 'm-read' }, { id: 'nope', ok: false, error: 'mail_gone' }, { id: 'm-flag', ok: true, from: 'inbox', to: sub.id, newId: 'm-flag' }]);
    expect((await call('PATCH', `/inbox/${box}/folders/${f.id}`, sara, { name: 'Clients' })).json.folder.name).toBe('Clients');
    expect((await call('DELETE', `/inbox/${box}/folders/${f.id}`, sara)).json).toEqual({ ok: true });   // like Outlook: its mail goes to Deleted Items
    expect((await list('?folder=deleted')).items.map((m: { id: string }) => m.id).sort()).toEqual(['m-flag', 'm-read']);

    const after = (await list('?limit=50&folder=inbox')).items as Array<{ id: string; read: boolean }>;
    for (const m of after) if (readBefore.has(m.id)) expect(m.read, m.id).toBe(readBefore.get(m.id));
  });

  it('the list: filters, order, the search fields and the whole mailbox, ordered by the provider', async () => {
    const unread = await list('?filter=unread&limit=50');
    expect(unread.sortedBy).toBe('server');
    expect(unread.items.every((m: { read: boolean }) => !m.read)).toBe(true);
    expect((await list('?filter=flagged')).items.map((m: { id: string }) => m.id)).toEqual(['m-flag']);
    expect((await list('?filter=has_files&limit=50')).items.map((m: { id: string }) => m.id)).toContain('m-attach');
    expect((await list('?from=noor&limit=50')).items.map((m: { id: string }) => m.id)).toEqual(['m-thread-3', 'm-thread-1']);
    const az = (await list('?sort=subject&dir=asc&limit=3')).items.map((m: { subject: string }) => m.subject);
    expect(az).toEqual([...az].sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase())));
    await call('POST', `/inbox/${box}/messages/m-plain/archive`, sara);
    const everywhere = await list('?scope=all&subject=Plain unread');
    expect(everywhere).toMatchObject({ scope: 'all' });
    expect(everywhere.items.map((m: { id: string; folderId: string }) => [m.id, m.folderId])).toEqual([['m-plain', 'archive']]);
  });

  it('download all: one zip of the mail\'s files', async () => {
    const r = await fetch(`${server.base}/inbox/${box}/messages/m-attach/attachments.zip`, { headers: { cookie: sara.cookie } });
    expect(r.status).toBe(200);
    expect(unzip(Buffer.from(await r.arrayBuffer())).map((e) => e.name)).toEqual(['Booking-confirmation-4471.pdf', 'cargo-photo.png']);
  });

  it('address suggestions answer from the company\'s records', async () => {
    const r = await call('GET', '/inbox/suggest?q=sara', sara);
    expect(r.json.items).toEqual([{ name: 'sara Coordinator', email: 'sara@fake-parity.test' }]);
  });
});
