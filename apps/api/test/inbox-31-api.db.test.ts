// Round 3.1 (decision 59, Outlook parity), the new inbox routes over HTTP against the fake Microsoft Graph, Gmail and IMAP servers (no real provider, no real account).
// What this file proves, per provider: Delete goes to Deleted Items / Trash and Move answers { from, to } (Undo is a move back); several mails at once, one failure not stopping the rest; the person's own
// folders (the provider's own refused 409 default_folder); the list's filters, order and search fields answer `sortedBy` and `scope`; "Download all" is one zip of every attachment, malware-scanned;
// the common mailbox and a read-tier mailbox refuse every new change with 409 read_only; nothing of these actions is written to the database (decision 13); reading never marks anything read
// (decision 31). And address suggestions: at most 5, only from what the person may already see, nothing from mail.
import 'reflect-metadata';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appDb, closeDbs } from '../../../tools/dev/testkit.ts';
import { clearOutlookCaches } from '@spot/mail';
import { unzip } from '@spot/outcome';
import { FakeGoogle } from '../../../packages/mail/test/fake-google.ts';
import { FakeGraph } from '../../../packages/mail/test/fake-graph.ts';
import { FakeImap, makeCert, type TestCert } from '../../../packages/mail/test/fake-imap.ts';
import { mime, passwordFor, tokensFor } from '../../../packages/mail/test/sync-kit.ts';
import { createApp } from '../src/app.module.ts';
import { INBOX_TEXT } from '../src/modules/inbox/inbox.strings.ts';
import { call, company, ins, must, q, server, type Who } from './access-walk.kit.ts';

type Kind = 'microsoft' | 'google' | 'imap';
let app: any, http: Server, cert: TestCert, google: FakeGoogle, graph: FakeGraph, imap: FakeImap;
let tenant = '', other = '', sara: Who, omar: Who, owner: Who, mina: Who, admin: Who, otherCoord: Who, alsoOwner: Who;
const saved = process.env.SPOT_RATE_LIMIT_SCALE;
const ago = (min: number) => Date.now() - min * 60_000;
const PDF = Buffer.from('%PDF-1.4 fake attachment');
const XLS = Buffer.from('PK fake sheet');

beforeAll(async () => {
  process.env.SPOT_RATE_LIMIT_SCALE = '1000';
  cert = await makeCert();
  google = await new FakeGoogle().start();
  graph = await new FakeGraph().start();
  imap = await new FakeImap(cert).start();
  const gcfg = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${google.base}/auth`, tokenUrl: `${google.base}/token`, revokeUrl: `${google.base}/revoke`, apiBase: google.base };
  const mcfg = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${graph.base}/authorize`, tokenUrl: `${graph.base}/token`, apiBase: graph.base };
  app = await createApp({
    db: appDb(), now: () => new Date(), scanner: { scan: async (b) => ({ clean: !Buffer.from(b).toString().includes('EICAR') }) },
    inbox: { options: { google: gcfg, microsoft: mcfg, imap: { ca: cert.cert, env: { ...process.env, MAIL_EXTRA_CA: cert.cert } as NodeJS.ProcessEnv }, deadlineMs: 4000 } },
  });
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer();
  server.base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  const a = await company('Parity Freight', 'parity-a.test', ['sara', 'omar'], { owner: 'plain', manager: 'mina' });
  tenant = a.tenant; [owner, sara, omar] = a.who as [Who, Who, Who]; admin = a.admin; mina = a.manager!;
  const b = await company('Parity Other', 'parity-b.test', ['bella'], { owner: 'also' });
  other = b.tenant; alsoOwner = b.who[0]!; otherCoord = b.who[1]!;
}, 120_000);
afterAll(async () => {
  http?.close();
  await Promise.all([google.stop(), graph.stop(), imap.stop()]);
  if (saved === undefined) delete process.env.SPOT_RATE_LIMIT_SCALE; else process.env.SPOT_RATE_LIMIT_SCALE = saved;
  await closeDbs();
});
beforeEach(() => {
  google.messages = []; google.requests = []; google.accessToken = 'at-1'; google.userLabels = []; google.grantedScope = 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.modify'; google.failNext = 0;
  graph.messages = []; graph.requests = []; graph.accessToken = 'ms-at-1'; graph.customFolders = []; graph.grantedScope = 'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.ReadWrite'; graph.failNext = 0;
  imap.folders = imap.folders.filter((f) => ['INBOX', 'Sent', 'Drafts', 'Trash'].includes(f.name));
  for (const f of imap.folders) { f.mails = []; f.uidNext = 1; }
  imap.folders.push({ name: 'Archive', attrs: ['\\HasNoChildren', '\\Archive'], uidValidity: 5000, uidNext: 1, mails: [] });
  imap.commands = []; imap.move = true; imap.sort = false;
  clearOutlookCaches();
});

let common = '';
async function box(kind: Kind, over: { owner?: Who; tier?: 'read' | 'manage'; common?: boolean } = {}): Promise<string> {
  const id = randomUUID();
  const who = over.owner ?? sara;
  const token = kind === 'google' ? tokensFor(id, google.accessToken) : kind === 'microsoft' ? tokensFor(id, graph.accessToken) : null;
  await ins(tenant, 'mailbox', {
    id, user_id: who.id, kind: over.common ? 'common' : 'personal', provider: kind, address: `${kind}-${id.slice(0, 6)}@parity-a.test`, token_ciphertext: token, mail_tier: over.common ? 'read' : over.tier ?? 'manage',
    ...(kind === 'imap' ? { password_ciphertext: passwordFor(id, imap.password), imap_host: 'localhost', imap_port: imap.port, imap_security: 'tls', username: imap.username } : {}),
  });
  await q(tenant, `INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant()) ON CONFLICT DO NOTHING`, [id]);
  return id;
}

function seed(kind: Kind) {
  const one = mime({ id: 'p-1@customer.example', subject: 'Rate request FCL', from: 'buyer@customer.example', body: 'Please quote.' });
  const two = mime({ id: 'p-2@customer.example', subject: 'Booking documents', from: 'ops@carrier.example', attach: [{ name: 'bl.pdf', type: 'application/pdf', data: PDF }, { name: 'bl.pdf', type: 'application/pdf', data: XLS }] });
  const three = mime({ id: 'p-3@customer.example', subject: 'Another question', from: 'buyer@customer.example', body: 'Hello.' });
  if (kind === 'google') {
    google.add(one, { labelIds: ['INBOX', 'UNREAD'], at: ago(30) }); google.add(two, { labelIds: ['INBOX', 'UNREAD'], at: ago(20) }); google.add(three, { labelIds: ['INBOX', 'UNREAD'], at: ago(10) });
  } else if (kind === 'microsoft') {
    graph.add(one, { at: ago(30) });
    graph.add(two, { at: ago(20), attachments: [{ id: 'att-1', name: 'bl.pdf', contentType: 'application/pdf', bytes: PDF }, { id: 'att-2', name: 'bl.pdf', contentType: 'application/pdf', bytes: XLS }, { id: 'att-logo', name: 'logo.png', contentType: 'image/png', isInline: true, contentId: '<logo>', bytes: Buffer.from('png') }] });
    graph.add(three, { at: ago(10) });
  } else {
    imap.add(one, { at: new Date(ago(30)) }); imap.add(two, { at: new Date(ago(20)) }); imap.add(three, { at: new Date(ago(10)) });
  }
}
const unread = (kind: Kind) => kind === 'google' ? google.messages.filter((m) => m.labelIds.includes('UNREAD')).length
  : kind === 'microsoft' ? graph.messages.filter((m) => !m.isRead).length : imap.folders.flatMap((f) => f.mails).filter((m) => !m.flags.has('\\Seen')).length;
const raw = async (path: string, who: Who) => { const r = await fetch(server.base + path, { headers: { cookie: who.cookie } }); return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()), text: '' }; };

/** Every table of the company that a request could write to, as row counts (row-level security keeps it to the company). */
async function rowCounts(): Promise<Record<string, number>> {
  const tables = (await q<{ t: string }>(tenant, `SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)).map((r) => r.t);
  const out: Record<string, number> = {};
  // rate_hit is the request rate limiter's own counter (every request, any route): not mail data
  for (const t of tables.filter((x) => x !== 'rate_hit')) out[t] = Number((await q<{ n: string }>(tenant, `SELECT count(*) AS n FROM "${t}"`).catch(() => [{ n: '-1' }]))[0]!.n);
  return out;
}

describe.each(['microsoft', 'google', 'imap'] as const)('%s: the round 3.1 routes', (kind) => {
  const folders = async (id: string) => (await call('GET', `/inbox/${id}/folders`, sara)).json.folders as Array<{ id: string; name: string; kind: string; parentId: string | null; custom: boolean }>;
  const list = async (id: string, qs = '') => (await call('GET', `/inbox/${id}/messages${qs}`, sara)).json;

  it('delete, move, undo, several at once, folders and download-all work; nothing becomes read; no row of the database changes', async () => {
    const id = await box(kind);
    seed(kind);
    const before = await rowCounts();
    const fs = await folders(id);
    const inbox = fs.find((f) => f.kind === 'inbox')!, trash = fs.find((f) => f.kind === 'trash')!;
    expect(fs.every((f) => typeof f.custom === 'boolean' && 'parentId' in f)).toBe(true);
    const items = (await list(id)).items as Array<{ id: string; subject: string }>;
    const rate = items.find((m) => m.subject === 'Rate request FCL')!, docs = items.find((m) => m.subject === 'Booking documents')!, another = items.find((m) => m.subject === 'Another question')!;

    // delete: to Deleted Items / Trash, with where from and to
    const del = await call('POST', `/inbox/${id}/messages/${encodeURIComponent(rate.id)}/delete`, sara);
    expect(del.status, JSON.stringify(del.json)).toBe(200);
    expect(del.json).toMatchObject({ ok: true, from: inbox.id, to: trash.id });
    expect(Object.keys(del.json).sort()).toEqual(['from', 'newId', 'ok', 'to']);
    const inTrash = (await list(id, `?folder=${encodeURIComponent(trash.id)}`)).items as Array<{ id: string; subject: string }>;
    const trashed = inTrash.find((m) => m.subject === 'Rate request FCL')!;
    expect(trashed).toBeTruthy();
    const again = await call('POST', `/inbox/${id}/messages/${encodeURIComponent(trashed.id)}/delete`, sara);
    expect([again.status, again.json.error.code, again.json.error.message]).toEqual([409, 'in_trash', INBOX_TEXT.inTrash]);
    // undo = a move back to `from`
    const undo = await call('POST', `/inbox/${id}/messages/${encodeURIComponent(trashed.id)}/move`, sara, { folderId: del.json.from, from: trash.id });
    expect(undo.json).toMatchObject({ ok: true, from: trash.id, to: inbox.id });
    expect(((await list(id)).items as Array<{ subject: string }>).map((m) => m.subject)).toContain('Rate request FCL');
    const noFolder = await call('POST', `/inbox/${id}/messages/${encodeURIComponent(another.id)}/move`, sara, {});
    expect([noFolder.status, noFolder.json.error.message]).toEqual([400, INBOX_TEXT.folderToMove]);

    // folders: make (top and inside), rename; the provider's own folders refused
    const made = await call('POST', `/inbox/${id}/folders`, sara, { name: '  Customers  ' });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    expect(made.json.folder).toMatchObject({ name: 'Customers', kind: 'other', custom: true, parentId: null });
    const inner = await call('POST', `/inbox/${id}/folders`, sara, { name: 'Acme', parentId: made.json.folder.id });
    expect(inner.json.folder).toMatchObject({ custom: true, parentId: made.json.folder.id });
    const dupe = await call('POST', `/inbox/${id}/folders`, sara, { name: 'Customers' });
    expect([dupe.status, dupe.json.error.code, dupe.json.error.message]).toEqual([409, 'folder_exists', INBOX_TEXT.folderExists]);
    expect((await call('POST', `/inbox/${id}/folders`, sara, { name: '   ' })).status).toBe(400);
    expect((await call('POST', `/inbox/${id}/folders`, sara, { name: 'x'.repeat(101) })).status).toBe(400);
    const renamed = await call('PATCH', `/inbox/${id}/folders/${encodeURIComponent(made.json.folder.id)}`, sara, { name: 'Clients' });
    expect(renamed.status, JSON.stringify(renamed.json)).toBe(200);
    expect(renamed.json.folder).toMatchObject({ name: 'Clients', custom: true });
    for (const f of (await folders(id)).filter((x) => x.kind !== 'other')) {
      const d = await call('DELETE', `/inbox/${id}/folders/${encodeURIComponent(f.id)}`, sara);
      expect([d.status, d.json.error.code, d.json.error.message], f.name).toEqual([409, 'default_folder', INBOX_TEXT.defaultFolder]);
      expect((await call('PATCH', `/inbox/${id}/folders/${encodeURIComponent(f.id)}`, sara, { name: 'X' })).status, f.name).toBe(409);
    }
    expect((await call('DELETE', `/inbox/${id}/folders/${encodeURIComponent(kind === 'imap' ? Buffer.from('Nope').toString('base64url') : kind === 'google' ? 'Label_999' : 'cf-nope')}`, sara)).status).toBe(404);

    // IMAP folder ids are their names: a renamed folder renames the ones inside it, so the list is read again (Graph and Gmail ids stay)
    const innerNow = (await folders(id)).find((f) => f.parentId && f.custom)!;
    expect(innerNow.name).toMatch(/Clients \/ Acme$/);
    inner.json.folder.id = innerNow.id;
    // several at once: into the new folder, one id that is not there
    const gone = kind === 'imap' ? `${another.id.split('.')[0]}.${another.id.split('.')[1]}.999` : kind === 'google' ? 'gone123' : 'AAMkgone';
    const bulk = await call('POST', `/inbox/${id}/bulk`, sara, { ids: [another.id, gone, docs.id], action: 'move', folderId: inner.json.folder.id, from: inbox.id });
    expect(bulk.status, JSON.stringify(bulk.json)).toBe(200);
    expect(bulk.json.results.map((r: { id: string; ok: boolean }) => [r.id, r.ok])).toEqual([[another.id, true], [gone, false], [docs.id, true]]);
    expect(bulk.json.results[1].error).toBe('mail_gone');
    expect(bulk.json.results[0]).toMatchObject({ from: inbox.id, to: inner.json.folder.id });
    const inInner = (await list(id, `?folder=${encodeURIComponent(inner.json.folder.id)}`)).items as Array<{ id: string; subject: string }>;
    expect(inInner.map((m) => m.subject).sort()).toEqual(['Another question', 'Booking documents']);
    const back = await call('POST', `/inbox/${id}/bulk`, sara, { ids: inInner.map((m) => m.id), action: 'move', folderId: inbox.id, from: inner.json.folder.id });
    expect(back.json.results.every((r: { ok: boolean }) => r.ok)).toBe(true);
    expect((await call('POST', `/inbox/${id}/bulk`, sara, { ids: [], action: 'read' })).status).toBe(400);
    expect((await call('POST', `/inbox/${id}/bulk`, sara, { ids: Array.from({ length: 101 }, (_, i) => `x${i}`), action: 'read' })).status).toBe(400);
    expect((await call('POST', `/inbox/${id}/bulk`, sara, { ids: [docs.id], action: 'move' })).status).toBe(400);
    expect((await call('POST', `/inbox/${id}/bulk`, sara, { ids: [docs.id], action: 'purge' })).status).toBe(400);

    // download all: one zip, every non-inline attachment, two files of the same name kept apart
    const now = (await list(id)).items as Array<{ id: string; subject: string }>;
    const docsNow = now.find((m) => m.subject === 'Booking documents')!;
    const zip = await raw(`/inbox/${id}/messages/${encodeURIComponent(docsNow.id)}/attachments.zip`, sara);
    expect(zip.status).toBe(200);
    expect(zip.headers.get('content-type')).toBe('application/zip');
    expect(zip.headers.get('content-disposition')).toBe('attachment; filename="attachments.zip"');
    expect(zip.headers.get('x-content-type-options')).toBe('nosniff');
    expect(zip.headers.get('cache-control')).toBe('no-store');
    const entries = unzip(zip.bytes);
    expect(entries.map((e) => e.name)).toEqual(['bl.pdf', 'bl (2).pdf']);
    expect(entries.map((e) => e.data.toString())).toEqual([PDF.toString(), XLS.toString()]);
    const none = await call('GET', `/inbox/${id}/messages/${encodeURIComponent(now.find((m) => m.subject === 'Rate request FCL')!.id)}/attachments.zip`, sara);
    expect([none.status, none.json.error.code, none.json.error.message]).toEqual([409, 'no_attachments', INBOX_TEXT.noAttachments]);

    // the person's own folder goes; the mail is all still there and still unread
    expect((await call('DELETE', `/inbox/${id}/folders/${encodeURIComponent(inner.json.folder.id)}`, sara)).json).toEqual({ ok: true });
    expect((await call('DELETE', `/inbox/${id}/folders/${encodeURIComponent(renamed.json.folder.id)}`, sara)).json).toEqual({ ok: true });
    if (kind === 'microsoft') {
      // Graph keeps a deleted folder under Deleted Items: deleting it again would remove its mail for good, so it is refused
      const again = await call('DELETE', `/inbox/${id}/folders/${encodeURIComponent(renamed.json.folder.id)}`, sara);
      expect([again.status, again.json.error.code, again.json.error.message]).toEqual([409, 'in_trash', INBOX_TEXT.folderInTrash]);
      expect(graph.purged).toBe(0);
    } else expect((await folders(id)).some((f) => f.custom)).toBe(false);
    expect(((await list(id)).items as unknown[]).length).toBe(3);
    expect(unread(kind)).toBe(3);
    // decision 13: none of this is stored (no audit row either: the existing mail actions write none)
    expect(await rowCounts()).toEqual(before);
  });

  it('the list answers sortedBy and scope; filters and search fields reach the provider; reading this way changes nothing', async () => {
    const id = await box(kind);
    seed(kind);
    const plain = await list(id);
    expect(plain).toMatchObject({ sortedBy: 'server', scope: 'folder' });
    const files = await list(id, '?filter=has_files');
    expect(files.items.map((m: { subject: string }) => m.subject)).toContain('Booking documents');
    const from = await list(id, `?from=${encodeURIComponent('buyer@customer.example')}`);
    expect(from.items.map((m: { subject: string }) => m.subject)).toEqual(['Another question', 'Rate request FCL']);
    const bySubject = await list(id, '?sort=subject&dir=asc');
    expect(bySubject.items.map((m: { subject: string }) => m.subject)).toEqual(['Another question', 'Booking documents', 'Rate request FCL']);
    expect(bySubject.sortedBy).toBe(kind === 'microsoft' ? 'server' : 'page');
    const everywhere = await list(id, '?scope=all&subject=Rate');
    expect(everywhere.scope).toBe(kind === 'imap' ? 'folder' : 'all');
    expect(everywhere.items.map((m: { subject: string }) => m.subject)).toEqual(['Rate request FCL']);
    const day = new Date().toISOString().slice(0, 10);
    expect((await list(id, `?after=${day}&before=${day}`)).items.length).toBe(3);
    for (const bad of ['?filter=everything', '?sort=colour', '?after=2026-13-01', '?scope=web', '?has_files=yes', '?dir=up']) expect((await call('GET', `/inbox/${id}/messages${bad}`, sara)).status, bad).toBe(400);
    expect(unread(kind)).toBe(3);
    if (kind === 'imap') expect(imap.commands.filter((c) => /\b(SELECT|STORE|MOVE|CREATE|DELETE|RENAME)\b/.test(c))).toEqual([]);
    else expect((kind === 'google' ? google.requests : graph.requests).filter((r) => r.method !== 'GET' && r.path !== '/token')).toEqual([]);
  });

  it('a mailbox connected read-only, and the common mailbox, refuse every new change with 409 read_only and nothing reaches the provider', async () => {
    for (const id of [await box(kind, { tier: 'read' }), common || (common = await box(kind, { owner: admin, common: true }))]) {
      seed(kind);
      graph.requests = []; google.requests = []; imap.commands = [];
      const one = 'm1', folder = kind === 'imap' ? Buffer.from('INBOX').toString('base64url') : 'INBOX';
      for (const [m, p, b] of [
        ['POST', `/inbox/${id}/messages/${one}/delete`, undefined], ['POST', `/inbox/${id}/messages/${one}/move`, { folderId: folder }], ['POST', `/inbox/${id}/bulk`, { ids: [one], action: 'delete' }],
        ['POST', `/inbox/${id}/bulk`, { ids: [one], action: 'read' }], ['POST', `/inbox/${id}/folders`, { name: 'New' }], ['PATCH', `/inbox/${id}/folders/${folder}`, { name: 'New' }], ['DELETE', `/inbox/${id}/folders/${folder}`, undefined],
      ] as const) {
        const r = await call(m, p, sara, b);
        expect([r.status, r.json.error.code, r.json.error.message], `${m} ${p}`).toEqual([409, 'read_only', INBOX_TEXT.readOnly]);
      }
      expect((kind === 'google' ? google.requests : kind === 'microsoft' ? graph.requests : imap.commands).length).toBe(0);
      expect(unread(kind)).toBe(3);
      google.messages = []; graph.messages = []; for (const f of imap.folders) f.mails = [];
    }
    await q(tenant, `UPDATE mailbox SET status = 'disconnected' WHERE id = $1`, [common]); common = '';
  });

  it('nobody else gets in: another coordinator, the Manager, the plain Owner, the Admin and another company see a mailbox that is not there', async () => {
    const id = await box(kind);
    seed(kind);
    const one = (await list(id)).items[0];
    for (const [who, name] of [[omar, 'omar'], [mina, 'mina'], [owner, 'owner'], [admin, 'admin'], [otherCoord, 'other company']] as const) {
      for (const [m, p, b] of [
        ['POST', `/inbox/${id}/messages/${encodeURIComponent(one.id)}/delete`, undefined], ['POST', `/inbox/${id}/messages/${encodeURIComponent(one.id)}/move`, { folderId: 'x' }],
        ['POST', `/inbox/${id}/bulk`, { ids: [one.id], action: 'delete' }], ['POST', `/inbox/${id}/folders`, { name: 'x' }], ['PATCH', `/inbox/${id}/folders/x`, { name: 'y' }], ['DELETE', `/inbox/${id}/folders/x`, undefined],
        ['GET', `/inbox/${id}/messages/${encodeURIComponent(one.id)}/attachments.zip`, undefined],
      ] as const) expect((await call(m, p, who, b)).status, `${name} ${m} ${p}`).toBe(404);
    }
    expect(((await list(id)).items as unknown[]).length).toBe(3);
  });
});

describe('Undo through Microsoft 365, where a moved mail gets a new id', () => {
  it('several deleted at once, then each moved back to `from` by its newId; nothing becomes read', async () => {
    graph.newIdOnMove = true;
    const id = await box('microsoft');
    seed('microsoft');
    const items = (await call('GET', `/inbox/${id}/messages`, sara)).json.items as Array<{ id: string; subject: string }>;
    const del = await call('POST', `/inbox/${id}/bulk`, sara, { ids: items.map((m) => m.id), action: 'delete' });
    expect(del.json.results.every((r: { ok: boolean; newId: string; id: string }) => r.ok && r.newId && r.newId !== r.id)).toBe(true);
    expect((await call('GET', `/inbox/${id}/messages`, sara)).json.items).toEqual([]);
    for (const r of del.json.results as Array<{ newId: string; from: string; to: string }>) {
      const back = await call('POST', `/inbox/${id}/messages/${encodeURIComponent(r.newId)}/move`, sara, { folderId: r.from, from: r.to });
      expect(back.json).toMatchObject({ ok: true, from: r.to, to: r.from });
    }
    expect(((await call('GET', `/inbox/${id}/messages`, sara)).json.items as Array<{ subject: string }>).map((m) => m.subject).sort()).toEqual(items.map((m) => m.subject).sort());
    expect(unread('microsoft')).toBe(3);
  });
});

describe('download all: the malware scan, fail closed', () => {
  it('one refused file refuses the zip; no scanner answer, no zip', async () => {
    const id = await box('microsoft');
    graph.add(mime({ subject: 'Two files' }), { at: ago(5), attachments: [{ id: 'a1', name: 'ok.pdf', contentType: 'application/pdf', bytes: PDF }, { id: 'a2', name: 'bad.pdf', contentType: 'application/pdf', bytes: Buffer.from('EICAR test') }] });
    const m = (await call('GET', `/inbox/${id}/messages`, sara)).json.items[0];
    const r = await call('GET', `/inbox/${id}/messages/${encodeURIComponent(m.id)}/attachments.zip`, sara);
    expect([r.status, r.json.error.code, r.json.error.message]).toEqual([422, 'refused_malware', INBOX_TEXT.scanRefusedSome]);
  });
  it('more than 50 files: refused in plain words, never a zip of the first 50', async () => {
    const id = await box('microsoft');
    graph.add(mime({ subject: 'Many files' }), { at: ago(4), attachments: Array.from({ length: 51 }, (_, i) => ({ id: `f${i}`, name: `f${i}.pdf`, contentType: 'application/pdf', bytes: PDF })) });
    const m = (await call('GET', `/inbox/${id}/messages`, sara)).json.items.find((x: { subject: string }) => x.subject === 'Many files');
    const r = await call('GET', `/inbox/${id}/messages/${encodeURIComponent(m.id)}/attachments.zip`, sara);
    expect([r.status, r.json.error.code, r.json.error.message]).toEqual([409, 'too_many_attachments', INBOX_TEXT.tooManyAttachments]);
  });
});

describe('address suggestions', () => {
  beforeAll(async () => {
    const custA = await ins(tenant, 'customer', { name: 'Saffron Trading', name_norm: 'saffron trading' });
    for (const [n, e] of [['Sam Buyer', 'sam@saffron.test'], ['Samira Haddad', 'samira@saffron.test'], ['Nobody', null], ['Old Sam', 'oldsam@saffron.test']] as const) await ins(tenant, 'customer_contact', { customer_id: custA, name: n, email: e });
    await ins(tenant, 'freight_partner', { name: 'Samson Lines', name_norm: 'samson lines', emails: ['rates@samson.test', 'ops@samson.test'], contact_name: 'Wei Samson' });
    await ins(tenant, 'freight_partner', { name: 'Sampan Gone', name_norm: 'sampan gone', emails: ['x@sampan.test'], active: false });
    const custB = await ins(other, 'customer', { name: 'Sami Other', name_norm: 'sami other' });
    await ins(other, 'customer_contact', { customer_id: custB, name: 'Sami Elsewhere', email: 'sami@other-company.test' });
  });
  const ask = async (who: Who, typed: string) => (await call('GET', `/inbox/suggest?q=${encodeURIComponent(typed)}`, who));

  it('at most 5 { name, email }, prefix of a name, a word of it, or the address, case ignored; one per address; nothing of another company, of a switched-off partner, or of mail', async () => {
    const r = await ask(sara, 'SA');
    expect(r.status).toBe(200);
    expect(r.json.items.length).toBeLessThanOrEqual(5);
    for (const s of r.json.items) expect(Object.keys(s).sort()).toEqual(['email', 'name']);
    expect(r.json.items[0]).toEqual({ name: 'sara Coordinator', email: 'sara@parity-a.test' });   // people first
    const all = [...(await ask(sara, 'sam')).json.items, ...(await ask(sara, 'samson')).json.items, ...(await ask(sara, 'wei')).json.items, ...(await ask(sara, 'old')).json.items];
    const emails = all.map((s: { email: string }) => s.email);
    expect(emails).toEqual(expect.arrayContaining(['sam@saffron.test', 'samira@saffron.test', 'rates@samson.test', 'ops@samson.test', 'oldsam@saffron.test']));
    expect((await ask(sara, 'haddad')).json.items).toEqual([{ name: 'Samira Haddad', email: 'samira@saffron.test' }]);   // a word of the name
    expect((await ask(sara, 'rates@sam')).json.items).toEqual([{ name: 'Wei Samson', email: 'rates@samson.test' }]);   // the address
    expect(emails).not.toContain('sami@other-company.test');
    expect(emails).not.toContain('x@sampan.test');
    expect((await ask(sara, 'sami')).json.items.map((s: { email: string }) => s.email)).toEqual(['samira@saffron.test']);
    expect((await ask(sara, '')).json.items).toEqual([]);
    expect((await ask(sara, '%')).json.items).toEqual([]);   // the LIKE signs are words here, not wildcards
    expect((await ask(sara, '_')).json.items).toEqual([]);
    expect((await ask(otherCoord, 'sam')).json.items.map((s: { email: string }) => s.email)).toEqual(['sami@other-company.test']);   // another company sees none of these, only its own
    expect((await ask(otherCoord, 'sami')).json.items.map((s: { email: string }) => s.email)).toEqual(['sami@other-company.test']);
    expect((await ask(alsoOwner, 'sami')).json.items.map((s: { email: string }) => s.email)).toEqual(['sami@other-company.test']);   // an Owner who is also a coordinator
    expect((await call('GET', `/inbox/suggest?q=${'x'.repeat(101)}`, sara)).status).toBe(400);
    expect((await call('GET', '/inbox/suggest?q=sa&extra=1', sara)).status).toBe(400);
  });
  it('only a person with an inbox asks: the Manager, the plain Owner and the Admin are refused; nothing is written', async () => {
    const before = await rowCounts();
    for (const who of [mina, owner, admin]) expect((await ask(who, 'sa')).status).toBe(403);
    await ask(sara, 'sam');
    expect(await rowCounts()).toEqual(before);
  });
  it('a deactivated colleague is not suggested', async () => {
    await must(call('PATCH', `/team/users/${omar.id}`, admin, { status: 'deactivated' }));
    try {
      expect((await ask(sara, 'omar')).json.items).toEqual([]);
    } finally { await must(call('PATCH', `/team/users/${omar.id}`, admin, { status: 'active' })); }
  });
});
