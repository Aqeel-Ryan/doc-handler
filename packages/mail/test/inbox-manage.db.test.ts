import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeUser } from '../../../tools/dev/testkit.ts';
import { clearOutlookCaches, type GoogleConfig, type MicrosoftConfig } from '../src/index.ts';
import { withMailPort, type InboxOptions, type ListOptions } from '../src/inbox/index.ts';
import { manageFolder, manageMany, manageMessage } from '../src/inbox/manage.ts';
import { InboxNotFound, InboxUnsupported, MailReadOnly } from '../src/inbox/types.ts';
import { FakeGoogle } from './fake-google.ts';
import { FakeGraph } from './fake-graph.ts';
import { FakeImap, makeCert, type TestCert } from './fake-imap.ts';
import { mime, passwordFor, tokensFor } from './sync-kit.ts';

/**
 * Round 3.1 (decision 59), per provider against the fakes (no real account): Delete goes to Deleted Items / Trash and never away for good; Move and its Undo (a move back to `from`); several mails at
 * once with one failure not stopping the rest; the person's own folders (make, rename, delete; the provider's own refused; an IMAP folder with mail refused); the list's filters, search fields and
 * order with `sortedBy` saying whether the provider ordered the folder or only the page. Throughout, nothing of this changes a mail's read state (decision 31).
 */
type Kind = 'microsoft' | 'google' | 'imap';
let db: Db, tenant: string, user: string;
let google: FakeGoogle, graph: FakeGraph, imap: FakeImap, cert: TestCert;
let opts: InboxOptions;
const ago = (min: number) => Date.now() - min * 60_000;
const inTenant = <T>(f: Parameters<typeof withTenant<T>>[2]) => withTenant(db, tenant, f);

async function makeMailbox(provider: Kind, tier: 'read' | 'manage' = 'manage'): Promise<string> {
  const id = randomUUID();
  const token = provider === 'google' ? tokensFor(id, google.accessToken) : provider === 'microsoft' ? tokensFor(id, graph.accessToken) : null;
  const pw = provider === 'imap' ? passwordFor(id, imap.password) : null;
  await inTenant(async (tx) => {
    await tx.query(
      `INSERT INTO mailbox (id, tenant_id, user_id, kind, provider, address, status, token_ciphertext, password_ciphertext, imap_host, imap_port, imap_security, username, sync_state, window_start, mail_tier)
       VALUES ($1, app_current_tenant(), $2, 'personal', $3, $4, 'connected', $5, $6, $7, $8, $9, $10, 'active', $11, $12)`,
      [id, user, provider, `p-${id.slice(0, 8)}@example.test`, token, pw, provider === 'imap' ? 'localhost' : null, provider === 'imap' ? imap.port : null, provider === 'imap' ? 'tls' : null, provider === 'imap' ? imap.username : null, new Date(ago(120)), tier]);
    await tx.query(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [id]);
  });
  return id;
}

beforeAll(async () => {
  db = appDb();
  tenant = await makeCompany();
  user = await inTenant((tx) => makeUser(tx));
  cert = await makeCert();
  google = await new FakeGoogle().start();
  graph = await new FakeGraph().start();
  imap = await new FakeImap(cert).start();
  const gcfg: GoogleConfig = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${google.base}/auth`, tokenUrl: `${google.base}/token`, revokeUrl: `${google.base}/revoke`, apiBase: google.base };
  const mcfg: MicrosoftConfig = { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${graph.base}/authorize`, tokenUrl: `${graph.base}/token`, apiBase: graph.base };
  opts = { google: gcfg, microsoft: mcfg, imap: { ca: cert.cert, env: { ...process.env, MAIL_EXTRA_CA: cert.cert } as NodeJS.ProcessEnv } };
});
afterAll(async () => {
  await Promise.all([google.stop(), graph.stop(), imap.stop()]);
  await closeDbs();
});
beforeEach(() => {
  google.messages = []; google.requests = []; google.accessToken = 'at-1'; google.userLabels = []; google.grantedScope = 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.modify';
  graph.messages = []; graph.requests = []; graph.accessToken = 'ms-at-1'; graph.customFolders = []; graph.grantedScope = 'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.ReadWrite';
  imap.folders = imap.folders.filter((f) => ['INBOX', 'Sent', 'Drafts', 'Trash'].includes(f.name));
  for (const f of imap.folders) { f.mails = []; f.uidNext = 1; }
  imap.commands = []; imap.move = true; imap.sort = false;
  clearOutlookCaches();
});

/** A mail with no attachment (not multipart), for the "has files" filter. */
const plainMail = (subject: string, from: string, to = 'person@example.test') => `Message-ID: <${randomUUID().slice(0, 8)}@x.example>\r\nFrom: <${from}>\r\nTo: ${to}\r\nSubject: ${subject}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHello there.\r\n`;

/** Four unread mails, one flagged, one with a file, one to somebody else, at known times. */
function seed(kind: Kind) {
  const mails: Array<{ raw: string; at: number; flagged?: boolean; files?: boolean }> = [
    { raw: plainMail('Banana rates', 'zed@carrier.example'), at: ago(60 * 24 * 3) },
    { raw: plainMail('Apple shipment', 'amy@buyer.example'), at: ago(60 * 24 * 2), flagged: true },
    { raw: mime({ subject: 'Cherry documents', from: 'bob@ops.example', attach: [{ name: 'c.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4 c') }] }), at: ago(60 * 24), files: true },
    { raw: plainMail('Date for loading', 'amy@buyer.example', 'other@elsewhere.example'), at: ago(30) },
  ];
  for (const m of mails) {
    if (kind === 'google') google.add(m.raw, { labelIds: ['INBOX', 'UNREAD', ...(m.flagged ? ['STARRED'] : [])], at: m.at });
    else if (kind === 'microsoft') graph.add(m.raw, { at: m.at, flagged: !!m.flagged, ...(m.files ? { attachments: [{ id: `att-${randomUUID().slice(0, 4)}`, name: 'c.pdf', contentType: 'application/pdf', bytes: Buffer.from('%PDF-1.4 c') }] } : {}) });
    else imap.add(m.raw, { at: new Date(m.at), flags: m.flagged ? ['\\Flagged'] : [] });
  }
}
const unreadEverywhere = (kind: Kind) =>
  kind === 'google' ? google.messages.filter((m) => m.labelIds.includes('UNREAD')).length
  : kind === 'microsoft' ? graph.messages.filter((m) => !m.isRead).length
  : imap.folders.flatMap((f) => f.mails).filter((m) => !m.flags.has('\\Seen')).length;

describe.each(['microsoft', 'google', 'imap'] as const)('%s: delete, move, several at once, folders', (kind) => {
  const inbox = async (id: string) => withMailPort(db, id, opts, async (p) => { const fs = await p.folders(); const f = fs.find((x) => x.kind === 'inbox')!; return { folders: fs, inbox: f.id, items: (await p.list(f.id, { limit: 50 })).items }; });

  it('Delete moves to Deleted Items / Trash (never for good), says where from and to; a second Delete there is refused; Undo is a move back; nothing becomes read', async () => {
    const id = await makeMailbox(kind);
    seed(kind);
    const before = await inbox(id);
    const one = before.items.find((m) => m.subject === 'Banana rates')!;
    const trash = before.folders.find((f) => f.kind === 'trash')!;
    const r = await manageMessage(db, id, one.id, { kind: 'delete' }, user, opts);
    expect(r.from).toBe(before.inbox);
    expect(r.to).toBe(trash.id);
    const newId = r.id ?? one.id;
    expect((await inbox(id)).items.map((m) => m.subject)).not.toContain('Banana rates');
    const inTrash = await withMailPort(db, id, opts, (p) => p.list(trash.id, { limit: 50 }));
    expect(inTrash.items.map((m) => m.subject)).toContain('Banana rates');
    expect(kind === 'google' ? google.messages.length : kind === 'microsoft' ? graph.messages.length : imap.folders.flatMap((f) => f.mails).length).toBe(4);   // nothing deleted for good
    const trashId = kind === 'imap' ? inTrash.items.find((m) => m.subject === 'Banana rates')!.id : newId;
    await expect(manageMessage(db, id, trashId, { kind: 'delete' }, user, opts)).rejects.toMatchObject({ code: 'in_trash' });
    const back = await manageMessage(db, id, trashId, { kind: 'move', folderId: r.from! }, user, opts);
    expect(back.to).toBe(before.inbox);
    expect((await inbox(id)).items.map((m) => m.subject)).toContain('Banana rates');
    expect(unreadEverywhere(kind)).toBe(4);
    if (kind === 'imap') { expect(imap.verbs()).toContain('UID MOVE'); expect(imap.verbs()).not.toContain('UID EXPUNGE'); }
    if (kind === 'google') expect(google.requests.some((q) => q.method === 'POST' && /\/messages\/[^/]+\/trash$/.test(q.path))).toBe(true);
    if (kind === 'microsoft') expect(graph.requests.filter((q) => q.method === 'DELETE')).toEqual([]);
  });

  it('the person\'s own folders: make one (and one inside it), move mail in and out, rename, delete; the provider\'s own folders are refused', async () => {
    const id = await makeMailbox(kind);
    seed(kind);
    const top = (await manageFolder(db, id, { kind: 'create', name: 'Projects' }, user, opts))!;
    expect(top).toMatchObject({ kind: 'other', custom: true, parentId: null });
    const child = (await manageFolder(db, id, { kind: 'create', name: 'Jebel Ali', parentId: top.id }, user, opts))!;
    expect(child.parentId).toBe(top.id);
    await expect(manageFolder(db, id, { kind: 'create', name: 'Projects' }, user, opts)).rejects.toMatchObject({ code: 'folder_exists' });
    const listed = (await inbox(id)).folders;
    expect(listed.find((f) => f.id === top.id)).toMatchObject({ custom: true, parentId: null });
    expect(listed.find((f) => f.id === child.id)).toMatchObject({ custom: true, parentId: top.id });
    expect(listed.filter((f) => f.kind !== 'other').every((f) => f.custom === false)).toBe(true);

    const one = (await inbox(id)).items.find((m) => m.subject === 'Apple shipment')!;
    const moved = await manageMessage(db, id, one.id, { kind: 'move', folderId: child.id }, user, opts);
    expect(moved).toMatchObject({ to: child.id });
    expect((await withMailPort(db, id, opts, (p) => p.list(child.id))).items.map((m) => m.subject)).toEqual(['Apple shipment']);
    const movedId = moved.id ?? (kind === 'imap' ? (await withMailPort(db, id, opts, (p) => p.list(child.id))).items[0]!.id : one.id);
    if (kind === 'imap') expect(moved.id).toBeTruthy();   // UIDPLUS COPYUID says the new UID
    const backAgain = await manageMessage(db, id, movedId, { kind: 'move', folderId: moved.from!, from: child.id }, user, opts);
    expect(backAgain.to).toBe((await inbox(id)).inbox);

    const renamed = (await manageFolder(db, id, { kind: 'rename', folderId: top.id, name: 'Jobs' }, user, opts))!;
    expect(renamed.name).toBe('Jobs');
    const names = (await inbox(id)).folders.map((f) => f.name);
    expect(names).toContain('Jobs');
    expect(names.some((n) => /Jobs \/ Jebel Ali$/.test(n))).toBe(true);

    for (const f of (await inbox(id)).folders.filter((x) => x.kind === 'inbox' || x.kind === 'sent' || x.kind === 'trash')) {
      await expect(manageFolder(db, id, { kind: 'delete', folderId: f.id }, user, opts), f.name).rejects.toMatchObject({ code: 'default_folder' });
      await expect(manageFolder(db, id, { kind: 'rename', folderId: f.id, name: 'X' }, user, opts), f.name).rejects.toMatchObject({ code: 'default_folder' });
    }
    const jobs = (await inbox(id)).folders.find((f) => f.name === 'Jobs')!;
    const jobsChild = (await inbox(id)).folders.find((f) => f.parentId === jobs.id)!;
    if (kind === 'imap') {
      // IMAP DELETE would remove the mail for good: a folder with folders or mail in it is refused
      await expect(manageFolder(db, id, { kind: 'delete', folderId: jobs.id }, user, opts)).rejects.toMatchObject({ code: 'folder_not_empty' });
      const m2 = (await inbox(id)).items[0]!;
      await manageMessage(db, id, m2.id, { kind: 'move', folderId: jobsChild.id }, user, opts);
      await expect(manageFolder(db, id, { kind: 'delete', folderId: jobsChild.id }, user, opts)).rejects.toMatchObject({ code: 'folder_not_empty' });
      const inside = (await withMailPort(db, id, opts, (p) => p.list(jobsChild.id))).items[0]!;
      await manageMessage(db, id, inside.id, { kind: 'move', folderId: (await inbox(id)).inbox }, user, opts);
    }
    expect(await manageFolder(db, id, { kind: 'delete', folderId: jobsChild.id }, user, opts)).toBeNull();
    expect(await manageFolder(db, id, { kind: 'delete', folderId: jobs.id }, user, opts)).toBeNull();
    if (kind === 'microsoft') {
      // Graph moves a deleted folder under Deleted Items; deleting it THERE would remove it and its mail for good: refused, the folder and the one inside it alike
      const trash = (await inbox(id)).folders.find((f) => f.kind === 'trash')!;
      expect((await inbox(id)).folders.find((f) => f.id === jobs.id)).toMatchObject({ parentId: trash.id, custom: true });
      await expect(manageFolder(db, id, { kind: 'delete', folderId: jobs.id }, user, opts)).rejects.toMatchObject({ code: 'in_trash' });
      await expect(manageFolder(db, id, { kind: 'delete', folderId: jobsChild.id }, user, opts)).rejects.toMatchObject({ code: 'in_trash' });
      expect(graph.purged).toBe(0);
      expect((await manageFolder(db, id, { kind: 'rename', folderId: jobs.id, name: 'Old jobs' }, user, opts))!.name).toBe('Old jobs');   // a rename there is fine
    } else expect((await inbox(id)).folders.some((f) => f.custom)).toBe(false);
    expect((await inbox(id)).items.length).toBe(4);   // no mail was lost
    expect(unreadEverywhere(kind)).toBe(4);
  });

  it('several at once: each mail separately, one that is gone does not stop the rest', async () => {
    const id = await makeMailbox(kind);
    seed(kind);
    const items = (await inbox(id)).items;
    const gone = kind === 'imap' ? `${items[0]!.id.split('.')[0]}.${items[0]!.id.split('.')[1]}.999` : kind === 'google' ? 'gone123' : 'AAMkgone';
    const ids = [items[0]!.id, gone, items[1]!.id];
    const read = await manageMany(db, id, ids, { kind: 'read', read: true }, user, opts);
    expect(read.map((r) => r.ok)).toEqual([true, false, true]);
    expect((read[1] as { error: unknown }).error).toBeInstanceOf(InboxNotFound);   // IMAP: asked first (UID SEARCH), as most servers answer OK to a UID that is not there
    expect(unreadEverywhere(kind)).toBe(2);
    const del = await manageMany(db, id, [items[2]!.id, gone, items[3]!.id], { kind: 'delete' }, user, opts);
    expect(del.map((r) => r.ok)).toEqual([true, false, true]);
    expect((await inbox(id)).items.length).toBe(2);
  });

  it('a mailbox connected read-only refuses every new change, and the mail is untouched', async () => {
    const id = await makeMailbox(kind, 'read');
    seed(kind);
    const one = (await inbox(id)).items[0]!;
    await expect(manageMessage(db, id, one.id, { kind: 'delete' }, user, opts)).rejects.toBeInstanceOf(MailReadOnly);
    await expect(manageMessage(db, id, one.id, { kind: 'move', folderId: (await inbox(id)).inbox }, user, opts)).rejects.toBeInstanceOf(MailReadOnly);
    await expect(manageMany(db, id, [one.id], { kind: 'archive' }, user, opts)).rejects.toBeInstanceOf(MailReadOnly);
    await expect(manageFolder(db, id, { kind: 'create', name: 'X' }, user, opts)).rejects.toBeInstanceOf(MailReadOnly);
    expect((await inbox(id)).items.length).toBe(4);
  });

  it('the list: filters, search fields and order; sortedBy says who ordered it; reading this way marks nothing read', async () => {
    const id = await makeMailbox(kind);
    seed(kind);
    const box = (await inbox(id)).inbox;
    const list = (o: ListOptions) => withMailPort(db, id, opts, (p) => p.list(box, { limit: 50, me: 'person@example.test', ...o }));
    const subjects = async (o: ListOptions) => (await list(o)).items.map((m) => m.subject);
    expect(await subjects({ filter: 'flagged' })).toEqual(['Apple shipment']);
    expect(await subjects({ filter: 'has_files' })).toEqual(['Cherry documents']);
    expect((await subjects({ filter: 'to_me' })).sort()).toEqual(['Apple shipment', 'Banana rates', 'Cherry documents']);
    expect(await subjects({ search: { from: 'amy@buyer.example' } })).toEqual(['Date for loading', 'Apple shipment']);
    expect(await subjects({ search: { subject: 'cherry' } })).toEqual(['Cherry documents']);
    const day = (min: number) => new Date(ago(min)).toISOString().slice(0, 10);
    expect(await subjects({ search: { after: day(60 * 24 * 2) } })).toEqual(['Date for loading', 'Cherry documents', 'Apple shipment']);
    expect(await subjects({ search: { before: day(60 * 24 * 2) } })).toEqual(['Apple shipment', 'Banana rates']);
    await withMailPort(db, id, opts, (p) => p.list(box, {}));
    const bySubject = await list({ sort: 'subject', dir: 'asc' });
    expect(bySubject.items.map((m) => m.subject)).toEqual(['Apple shipment', 'Banana rates', 'Cherry documents', 'Date for loading']);
    expect(bySubject.sortedBy).toBe(kind === 'microsoft' ? 'server' : 'page');   // Gmail cannot order; this IMAP server has no SORT
    const unreadFlagged = await list({ filter: 'unread' });
    expect(unreadFlagged.items.length).toBe(4);
    const oldest = await list({ sort: 'date', dir: 'asc' });
    expect(oldest.items[0]!.subject).toBe('Banana rates');
    if (kind === 'imap') {
      imap.sort = true;
      const sorted = await list({ sort: 'from', dir: 'asc', filter: 'unread' });
      expect(sorted.sortedBy).toBe('server');
      expect(sorted.items.map((m) => m.from?.address)).toEqual(['amy@buyer.example', 'amy@buyer.example', 'bob@ops.example', 'zed@carrier.example']);
      expect(imap.verbs()).toContain('UID SORT');
      const paged = await list({ sort: 'subject', dir: 'desc', limit: 3 });
      expect(paged.items.map((m) => m.subject)).toEqual(['Date for loading', 'Cherry documents', 'Banana rates']);
      expect((await list({ sort: 'subject', dir: 'desc', limit: 3, cursor: paged.nextCursor })).items.map((m) => m.subject)).toEqual(['Apple shipment']);
    }
    const all = await list({ scope: 'all', search: { subject: 'shipment' } });
    expect(all.scope).toBe(kind === 'imap' ? 'folder' : 'all');
    expect(all.items.map((m) => m.subject)).toEqual(['Apple shipment']);
    expect(unreadEverywhere(kind)).toBe(4);
    if (kind === 'imap') expect(imap.commands.filter((c) => /\b(SELECT|STORE)\b/.test(c))).toEqual([]);
    else expect((kind === 'google' ? google.requests : graph.requests).filter((r) => r.method !== 'GET' && r.path !== '/token')).toEqual([]);
  });
});

describe('the fakes refuse what MARSA must never ask', () => {
  it('Graph: a mail moves by name only to inbox, archive, deleteditems or junkemail; never to a hidden system folder by name or by id', async () => {
    const id = await makeMailbox('microsoft');
    seed('microsoft');
    graph.requests = [];
    for (const name of ['recoverableitemsdeletions', 'outbox', 'msgfolderroot', 'sentitems', 'drafts']) await expect(manageMessage(db, id, graph.messages[0]!.id, { kind: 'move', folderId: name }, user, opts), name).rejects.toMatchObject({ code: 'cannot_move' });
    expect(graph.requests.filter((r) => r.method !== 'GET' && r.path !== '/token')).toEqual([]);
    expect(await manageMessage(db, id, graph.messages[0]!.id, { kind: 'move', folderId: 'junkemail' }, user, opts)).toMatchObject({ to: graph.folderId('junkemail') });
    for (const name of ['inbox', 'deleteditems']) await expect(manageFolder(db, id, { kind: 'delete', folderId: name }, user, opts), name).rejects.toMatchObject({ code: 'default_folder' });
  });
  it('Graph: a mail the provider refuses (403) in a batch fails alone as read_only, wherever it is in the batch; the mailbox\'s tier decides the whole', async () => {
    const id = await makeMailbox('microsoft');
    seed('microsoft');
    const ids = graph.messages.map((m) => m.id);
    for (const refused of [ids[1]!, ids[0]!]) {
      graph.refuseIds = new Set([refused]);
      const r = await manageMany(db, id, ids.slice(0, 3), { kind: 'flag', flagged: true }, user, opts);
      expect(r.map((x) => x.ok)).toEqual(ids.slice(0, 3).map((x) => x !== refused));
      expect((r.find((x) => !x.ok) as { error: unknown }).error).toBeInstanceOf(MailReadOnly);
    }
    graph.refuseIds = new Set([ids[0]!]);
    await expect(manageMessage(db, id, ids[0]!, { kind: 'read', read: true }, user, opts)).rejects.toBeInstanceOf(MailReadOnly);   // one mail: the plain read-only answer
    graph.refuseIds = new Set();
  });
  it('Graph folder delete FAILS CLOSED: a folder under a deleted one is refused; a failing Deleted Items or root lookup, or a failing parent read, refuses the delete; nothing is removed for good', async () => {
    const id = await makeMailbox('microsoft');
    seed('microsoft');
    graph.purged = 0;
    const parent = (await manageFolder(db, id, { kind: 'create', name: 'Parent' }, user, opts))!;
    const child = (await manageFolder(db, id, { kind: 'create', name: 'Child', parentId: parent.id }, user, opts))!;
    expect(await manageFolder(db, id, { kind: 'delete', folderId: parent.id }, user, opts)).toBeNull();   // to Deleted Items, with the child
    await expect(manageFolder(db, id, { kind: 'delete', folderId: child.id }, user, opts)).rejects.toMatchObject({ code: 'in_trash' });
    expect(graph.purged).toBe(0);
    const other = (await manageFolder(db, id, { kind: 'create', name: 'Other' }, user, opts))!;
    const inner = (await manageFolder(db, id, { kind: 'create', name: 'Inner', parentId: other.id }, user, opts))!;
    for (const fail of [/\/mailFolders\/deleteditems$/, /\/mailFolders\/msgfolderroot$/, new RegExp(`/mailFolders/${other.id}$`)]) {
      graph.failFolderReads = fail;
      graph.requests = [];
      await expect(manageFolder(db, id, { kind: 'delete', folderId: inner.id }, user, { ...opts, deadlineMs: 15_000 }), String(fail)).rejects.toMatchObject({ code: 'in_trash_unknown' });
      expect(graph.requests.filter((r) => r.method === 'DELETE')).toEqual([]);
    }
    graph.failFolderReads = null;
    expect(graph.purged).toBe(0);
    expect(await manageFolder(db, id, { kind: 'delete', folderId: inner.id }, user, opts)).toBeNull();   // once Graph answers, the walk reaches the root
  }, 30_000);
  it('Gmail: deleting a mail that is only under the person\'s label answers that label as `from`, so Undo puts it back', async () => {
    const id = await makeMailbox('google');
    google.userLabels = [{ id: 'Label_7', name: 'Jobs' }];
    const m = google.add(mime({ subject: 'Only labelled' }), { labelIds: ['Label_7', 'UNREAD'] });
    const del = await manageMessage(db, id, m.id, { kind: 'delete', from: 'Label_7' }, user, opts);
    expect(del).toMatchObject({ from: 'Label_7', to: 'TRASH' });
    await manageMessage(db, id, m.id, { kind: 'move', folderId: del.from!, from: 'TRASH' }, user, opts);
    expect(google.messages.find((x) => x.id === m.id)!.labelIds.sort()).toEqual(['Label_7', 'UNREAD']);
  });
  it('IMAP: a folder name with * or %, or a top-level Inbox, is a plain bad_name', async () => {
    const id = await makeMailbox('imap');
    for (const name of ['A*', 'B%', 'inbox', 'INBOX']) await expect(manageFolder(db, id, { kind: 'create', name }, user, opts), name).rejects.toMatchObject({ code: 'bad_name' });
  });
  it('Graph: a move to a folder that is not there is "not found", not a crash', async () => {
    const id = await makeMailbox('microsoft');
    seed('microsoft');
    const one = graph.messages[0]!;
    await expect(manageMessage(db, id, one.id, { kind: 'move', folderId: 'cf-nothere' }, user, opts)).rejects.toBeInstanceOf(InboxNotFound);
  });
  it('Gmail: a move to Sent or Drafts is refused before any request', async () => {
    const id = await makeMailbox('google');
    seed('google');
    google.requests = [];
    await expect(manageMessage(db, id, google.messages[0]!.id, { kind: 'move', folderId: 'SENT' }, user, opts)).rejects.toBeInstanceOf(InboxUnsupported);
    expect(google.requests.filter((r) => r.method !== 'GET' && r.path !== '/token')).toEqual([]);
  });
});
