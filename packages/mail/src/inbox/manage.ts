import type { Db, Tx } from '@spot/db';
import { GmailConflict, GMAIL_USER_LABEL, googleConfig, MailNotFound, ManageDenied, ReconnectNeeded, type Gmail } from '../google.ts';
import type { ManageGrant } from '../grant.ts';
import { imapEndpoint, imapLogin } from '../imap-mailbox.ts';
import { decodeMailboxName, encodeMailboxName, MailProblem, openImap, type Folder, type ImapClient } from '../imap.ts';
import { GraphHttpError, microsoftConfig, type Outlook } from '../microsoft.ts';
import { gmailFor, NotSetUp, outlookFor } from '../sync/readers.ts';
import { pgStore, runnerFor, type PollStore, type ReadRow } from '../sync/store.ts';
import { findArchiveFolder, findTrashFolder, imapFolderId, imapMessageId, kindOfFolder, parentFolderName } from './imap.ts';
import { guardProvider, type InboxOptions } from './open.ts';
import { InboxNotFound, InboxUnsupported, MailNeedsReconnect, MailReadOnly, MailUnavailable, type InboxFolder, type MoveResult } from './types.ts';

/**
 * THE ONLY WRITES OF THE INBOX (decision 31: a mail becomes read only when the person opens it or marks it; decision 59: the inbox behaves like Outlook). Exported as '@spot/mail/manage', imported only
 * by the inbox write routes (apps/api/src/modules/inbox): nothing the worker, the intake, Aqeel or a read route can reach. apps/api/test/no-auto-send.unit.test.ts keeps it so.
 *
 *                   IMAP                                   Microsoft Graph                          Gmail
 *   read / unread   UID STORE \Seen                        PATCH isRead                             modify UNREAD
 *   flag / unflag   UID STORE \Flagged                     PATCH flag                               modify STARRED
 *   archive         UID MOVE to \Archive                   move to "archive"                        modify, remove INBOX
 *   delete          UID MOVE to \Trash                     move to "deleteditems"                   messages.trash
 *   move            UID MOVE to the folder                 move to the folder                       modify: add the label, remove the one it was in
 *   folders         CREATE / RENAME / DELETE (empty only)  mailFolders POST / PATCH / DELETE        labels create / patch / delete (the person's own)
 *
 * Delete always goes to Deleted Items or Trash; nothing is ever deleted for good (a mail already in the Trash is refused, `in_trash`). The provider's own folders are never renamed or deleted.
 * Each needs the mailbox's `manage` tier (what was granted: Mail.ReadWrite, gmail.modify, an IMAP login used with write commands) and a personal mailbox: the common mailbox is shared, so
 * one person's click never changes its state for everyone. A mailbox connected for reading only answers MailReadOnly (the route's plain 409), and a provider that refuses with 403 answers the same.
 * Nothing of a mail is stored: the answers carry folder and message ids only.
 */
export type ManageOp =
  | { kind: 'read'; read: boolean } | { kind: 'flag'; flagged: boolean } | { kind: 'archive' }
  /** `from`: the folder the person is looking at (Gmail: a mail only under the person's own label answers that label as `from`, so Undo can put it back). */
  | { kind: 'delete'; from?: string | null }
  /** `from`: the folder the person is looking at (Gmail: the label to take off; the others know where a mail is). */
  | { kind: 'move'; folderId: string; from?: string | null };
export type ManageResult = Partial<MoveResult>;
export type FolderOp = { kind: 'create'; name: string; parentId?: string | null } | { kind: 'rename'; folderId: string; name: string } | { kind: 'delete'; folderId: string };
export type ManyResult = { id: string; ok: true; result: ManageResult } | { id: string; ok: false; error: unknown };

/** The proof that a person's click asked for this. Only this file makes one. */
export const userClick = (userId: string): ManageGrant => ({ kind: 'user_click', userId });

const deadlineFor = (o: InboxOptions, n: number) => (o.deadlineMs ?? (Number(process.env.INBOX_DEADLINE_MS) || 25_000)) + Math.max(0, n - 1) * 2_000;

/** The mailbox, if a person may change it: connected, personal, manage tier. */
async function openForChange(db: Db | Tx, mailboxId: string): Promise<{ store: PollStore; mb: ReadRow }> {
  const { run, known } = runnerFor(db, mailboxId);
  if (!(await known())) throw new InboxNotFound('no such mailbox');
  const store = pgStore(run);
  const mb = await store.load(mailboxId);
  if (!mb) throw new InboxNotFound('no such mailbox');
  if (mb.status !== 'connected') throw new MailNeedsReconnect(mb.status);
  if (mb.kind !== 'personal' || mb.mail_tier !== 'manage') throw new MailReadOnly('this mailbox is connected read-only');
  return { store, mb };
}

/** Errors that end a whole batch (the sign-in, the grant): every other error belongs to one mail only. */
const stopsAll = (e: unknown) => e instanceof ReconnectNeeded || e instanceof ManageDenied || e instanceof MailNeedsReconnect || (e instanceof MailProblem && ['auth', 'imap_disabled', 'certificate', 'blocked', 'tls_required'].includes(e.kind));
/** A provider's "not there" and "already there" in the port's own words. */
function named(e: unknown): unknown {
  if (e instanceof MailNotFound || (e instanceof GraphHttpError && (e.status === 404 || e.status === 400))) return new InboxNotFound('not found');
  if (e instanceof GmailConflict || (e instanceof GraphHttpError && e.status === 409)) return new InboxUnsupported('A folder of that name is already there.', 'folder_exists');
  return e;
}
/** One mail's failure in a batch, in the port's own words (what guardProvider does for a whole call). */
function plain(e: unknown): unknown {
  e = named(e);
  if (e instanceof MailProblem || e instanceof GraphHttpError || e instanceof NotSetUp || e instanceof TypeError || ['TimeoutError', 'AbortError'].includes((e as { name?: string })?.name ?? '') || /^(Gmail|Graph) /.test((e as Error)?.message ?? '')) {
    return new MailUnavailable('the mail provider could not make the change');
  }
  return e;
}

/** One session of changes on one mailbox: the provider's client opened once, each mail changed separately. */
interface Session { one(id: string, op: ManageOp): Promise<ManageResult>; folder(op: FolderOp): Promise<InboxFolder | null>; close(): Promise<void> }

function graphSession(c: Outlook, grant: ManageGrant): Session {
  const wk = new Map<string, Promise<string | null>>();
  const wellKnown = (name: string) => { if (!wk.has(name)) wk.set(name, c.readJson(`/v1.0/me/mailFolders/${name}?$select=id`).then((r: any) => (r?.id ? String(r.id) : null), (e) => { if (e instanceof ReconnectNeeded) throw e; return null; })); return wk.get(name)!; };
  const where = async (id: string) => String((await c.readJson(`/v1.0/me/messages/${encodeURIComponent(id)}?$select=id,parentFolderId`))?.parentFolderId ?? '') || null;
  const SAFE = /^[A-Za-z0-9_=+\-.]{1,400}$/;
  const DEFAULTS = ['inbox', 'sentitems', 'drafts', 'deleteditems', 'junkemail', 'archive', 'outbox', 'conversationhistory', 'scheduled', 'syncissues', 'clutter', 'msgfolderroot', 'searchfolders', 'recoverableitemsdeletions'];
  /** Graph's well-known names are lower-case words; an id never is. A name is always one of the provider's own folders. */
  const isName = (x: string) => /^[a-z]+$/.test(x);
  const isDefault = async (fid: string) => isName(fid) || (await Promise.all(DEFAULTS.map(wellKnown))).includes(fid);
  /** The names a mail may be moved to by name; any other target must be a folder id of the mailbox, and not one of its hidden system folders. */
  const MOVE_NAMES = new Set(['inbox', 'archive', 'deleteditems', 'junkemail']);
  const HIDDEN = ['outbox', 'conversationhistory', 'scheduled', 'syncissues', 'msgfolderroot', 'searchfolders', 'recoverableitemsdeletions'];
  const checkTarget = async (fid: string) => {
    if (isName(fid)) { if (!MOVE_NAMES.has(fid)) throw new InboxUnsupported('A mail cannot be moved to that folder.', 'cannot_move'); return; }
    await c.readJson(`/v1.0/me/mailFolders/${encodeURIComponent(fid)}?$select=id`);   // 404: not a folder of this mailbox
    if ((await Promise.all(HIDDEN.map(wellKnown))).includes(fid)) throw new InboxUnsupported('A mail cannot be moved to that folder.', 'cannot_move');
  };
  /**
   * Whether a folder sits inside Deleted Items (Graph moves a deleted folder there; deleting it again would remove it and its mail for good). FAILS CLOSED: the ids of Deleted Items and of the
   * mailbox's root are read afresh (never a remembered "not found"), every folder of the parentFolderId chain must be read, and only a walk that reaches the root without meeting Deleted Items
   * answers false. Anything else (an error, a slow or throttled Graph, no parent, a loop, more than 20 steps) is refused as `in_trash_unknown`; a folder that is not there is "not found".
   */
  const insideTrash = async (fid: string): Promise<boolean> => {
    const unknown = () => new InboxUnsupported('Your mailbox did not say where this folder is, so it was not deleted.', 'in_trash_unknown');
    const read = async (path: string): Promise<any> => {
      try { return await c.readJson(path); } catch (e) { if (e instanceof ReconnectNeeded) throw e; throw e instanceof GraphHttpError && e.status === 404 && path.includes(encodeURIComponent(fid)) ? new InboxNotFound('no such folder') : unknown(); }
    };
    const idOf = async (name: string) => { const r = await read(`/v1.0/me/mailFolders/${name}?$select=id`); if (!r?.id) throw unknown(); return String(r.id); };
    const trash = await idOf('deleteditems');
    const root = await idOf('msgfolderroot');
    if (fid === trash || fid === root) return true;
    const seen = new Set<string>();
    let at = fid;
    for (let i = 0; i < 20; i++) {
      seen.add(at);
      const f = await read(`/v1.0/me/mailFolders/${encodeURIComponent(at)}?$select=id,parentFolderId`);
      const parent = f?.parentFolderId ? String(f.parentFolderId) : null;
      if (!parent || seen.has(parent)) throw unknown();
      if (parent === trash) return true;
      if (parent === root) return false;
      at = parent;
    }
    throw unknown();
  };
  const move = async (id: string, dest: string): Promise<ManageResult> => {
    const from = await where(id);
    const ans = await c.manage(grant, dest === 'archive' ? { kind: 'archive', id } : { kind: 'move', id, destinationId: dest });
    return { from, to: ans?.parentFolderId ? String(ans.parentFolderId) : dest === 'archive' || dest === 'deleteditems' ? await wellKnown(dest) : dest, id: ans?.id ? String(ans.id) : null };
  };
  const asFolder = (f: any, parentId: string | null): InboxFolder => ({ id: String(f.id), name: String(f.displayName ?? ''), kind: 'other', unread: Number(f.unreadItemCount ?? 0), total: Number(f.totalItemCount ?? 0), parentId, custom: true });
  return {
    async one(id, op) {
      if (!SAFE.test(id)) throw new InboxNotFound('bad id');
      if (op.kind === 'read') { await c.manage(grant, { kind: 'read', id, read: op.read }); return {}; }
      if (op.kind === 'flag') { await c.manage(grant, { kind: 'flag', id, flagged: op.flagged }); return {}; }
      if (op.kind === 'archive') return move(id, 'archive');
      if (op.kind === 'delete') {
        const trash = await wellKnown('deleteditems');
        if (trash && (await where(id)) === trash) throw new InboxUnsupported('This mail is already in Deleted Items.', 'in_trash');
        return move(id, 'deleteditems');
      }
      if (!SAFE.test(op.folderId)) throw new InboxNotFound('no such folder');
      await checkTarget(op.folderId);
      return move(id, op.folderId);
    },
    async folder(op) {
      if (op.kind === 'create') {
        if (op.parentId && !SAFE.test(op.parentId)) throw new InboxNotFound('no such folder');
        return asFolder(await c.manage(grant, { kind: 'folder_create', parentId: op.parentId ?? null, name: op.name }), op.parentId ?? null);
      }
      if (!SAFE.test(op.folderId)) throw new InboxNotFound('no such folder');
      if (await isDefault(op.folderId)) throw new InboxUnsupported('This is one of your mailbox\'s own folders: it cannot be renamed or deleted.', 'default_folder');
      if (op.kind === 'rename') { const f = await c.manage(grant, { kind: 'folder_rename', id: op.folderId, name: op.name }); return asFolder({ id: op.folderId, ...f, displayName: f?.displayName ?? op.name }, f?.parentFolderId ? String(f.parentFolderId) : null); }
      if (await insideTrash(op.folderId)) throw new InboxUnsupported('This folder is already in Deleted Items.', 'in_trash');
      await c.manage(grant, { kind: 'folder_delete', id: op.folderId });
      return null;
    },
    async close() { /* nothing is kept */ },
  };
}

function gmailSession(g: Gmail, grant: ManageGrant): Session {
  const SAFE = /^[A-Za-z0-9_-]{1,200}$/;
  const labelsOf = async (id: string): Promise<string[]> => ((await g.readJson(`/gmail/v1/users/me/messages/${id}?format=minimal`))?.labelIds ?? []).map(String);
  /** Where a mail "is" in Gmail's folders: the Trash, Spam or the Inbox; null for a mail only under the person's labels or in All Mail. */
  const location = (labels: string[]) => (['TRASH', 'SPAM', 'INBOX'].find((l) => labels.includes(l)) ?? null);
  const labelName = async (id: string) => String((await g.readJson(`/gmail/v1/users/me/labels/${id}`))?.name ?? '');
  const asFolder = (l: any, parentId: string | null): InboxFolder => ({ id: String(l.id), name: String(l.name ?? '').split('/').join(' / '), kind: 'other', unread: 0, total: 0, parentId, custom: true });
  return {
    async one(id, op) {
      if (!SAFE.test(id)) throw new InboxNotFound('bad id');
      if (op.kind === 'read') { await g.manage(grant, id, op.read ? { remove: ['UNREAD'] } : { add: ['UNREAD'] }); return {}; }
      if (op.kind === 'flag') { await g.manage(grant, id, op.flagged ? { add: ['STARRED'] } : { remove: ['STARRED'] }); return {}; }
      if (op.kind === 'archive') { await g.manage(grant, id, { remove: ['INBOX'] }); return { from: 'INBOX', to: null, id }; }
      const labels = await labelsOf(id);
      if (op.kind === 'delete') {
        if (labels.includes('TRASH')) throw new InboxUnsupported('This mail is already in the Trash.', 'in_trash');
        await g.manageTrash(grant, id, true);
        const hint = op.from && labels.includes(op.from) && GMAIL_USER_LABEL.test(op.from) ? op.from : null;
        return { from: location(labels) ?? hint, to: 'TRASH', id };
      }
      const to = op.folderId;
      if (to === 'TRASH') {
        if (labels.includes('TRASH')) return { from: 'TRASH', to: 'TRASH', id };
        await g.manageTrash(grant, id, true);
        return { from: location(labels), to: 'TRASH', id };
      }
      if (!(to === 'INBOX' || to === 'SPAM' || GMAIL_USER_LABEL.test(to))) throw new InboxUnsupported('A mail cannot be moved to that folder.', 'cannot_move');
      const hinted = op.from && labels.includes(op.from) && (op.from === 'INBOX' || op.from === 'SPAM' || op.from === 'TRASH' || GMAIL_USER_LABEL.test(op.from)) ? op.from : null;
      const from = hinted ?? location(labels);
      if (from === 'TRASH') {
        await g.manageTrash(grant, id, false);
        if (!labels.includes(to) || to === 'INBOX') await g.manage(grant, id, { add: [to] });
        return { from, to, id };
      }
      if (from !== to) await g.manage(grant, id, { add: [to], ...(from ? { remove: [from] } : {}) });
      return { from, to, id };
    },
    async folder(op) {
      if (op.kind === 'create') {
        if (op.parentId && !GMAIL_USER_LABEL.test(op.parentId)) throw new InboxUnsupported('Folders can be made only at the top or inside your own folders.', 'default_folder');
        const parent = op.parentId ? await labelName(op.parentId) : null;
        return asFolder(await g.manageLabel(grant, { kind: 'create', name: parent ? `${parent}/${op.name}` : op.name }), op.parentId ?? null);
      }
      if (!GMAIL_USER_LABEL.test(op.folderId)) throw new InboxUnsupported('This is one of your mailbox\'s own folders: it cannot be renamed or deleted.', 'default_folder');
      if (op.kind === 'delete') { await g.manageLabel(grant, { kind: 'delete', id: op.folderId }); return null; }
      // a nested label is named "Parent/Child": the new name keeps the parent part, and the labels inside it are renamed with it (Gmail does not do that by itself)
      const old = await labelName(op.folderId);
      const at = old.lastIndexOf('/');
      const name = at > 0 ? `${old.slice(0, at)}/${op.name}` : op.name;
      const done = await g.manageLabel(grant, { kind: 'rename', id: op.folderId, name });
      const all: any[] = ((await g.readJson('/gmail/v1/users/me/labels'))?.labels ?? []).filter((l: any) => l.type === 'user' && String(l.name).startsWith(`${old}/`));
      for (const l of all.slice(0, 50)) await g.manageLabel(grant, { kind: 'rename', id: String(l.id), name: `${name}/${String(l.name).slice(old.length + 1)}` });
      const parentName = at > 0 ? old.slice(0, at) : null;
      const parentId = parentName ? String(((await g.readJson('/gmail/v1/users/me/labels'))?.labels ?? []).find((l: any) => String(l.name) === parentName)?.id ?? '') || null : null;
      return asFolder({ id: op.folderId, ...done, name: done?.name ?? name }, parentId);
    },
    async close() { /* nothing is kept */ },
  };
}

async function imapSession(mb: ReadRow, o: InboxOptions, grant: ManageGrant): Promise<Session> {
  void grant;   // the IMAP door is the client opened with mayManage below (only this file opens one for the inbox)
  const c: ImapClient = await openImap(imapEndpoint(mb), imapLogin(mb), { ...(o.imap ?? {}), mayManage: true });
  let folders: Folder[] | null = null;
  const list = async (fresh = false) => (folders = !fresh && folders ? folders : await c.list());
  let selected: { name: string; validity: string } | null = null;
  const select = async (name: string) => {
    if (selected?.name !== name) selected = { name, validity: (await c.selectForWrite(name).catch(() => { throw new InboxNotFound('no such folder'); })).uidValidity };
    return selected;
  };
  const parse = (id: string) => {
    const m = /^([A-Za-z0-9_-]{1,400})\.(\d{1,12})\.(\d{1,12})$/.exec(id);
    if (!m) throw new InboxNotFound('bad id');
    return { folder: Buffer.from(m[1]!, 'base64url').toString('utf8'), validity: m[2]!, uid: Number(m[3]) };
  };
  const folderName = (fid: string) => { const n = Buffer.from(fid, 'base64url').toString('utf8'); if (!/^[A-Za-z0-9_-]{1,400}$/.test(fid) || !n) throw new InboxNotFound('no such folder'); return n; };
  const move = async (folder: string, uid: number, target: string): Promise<ManageResult> => {
    const got = await c.moveOne(uid, target);
    return { from: imapFolderId(folder), to: imapFolderId(target), id: got ? imapMessageId(target, got.uidValidity, got.uid) : null };
  };
  const asFolder = (wire: string, f: Folder | undefined, parent: string | null): InboxFolder => ({
    id: imapFolderId(wire), name: decodeMailboxName(f?.delimiter ? wire.split(f.delimiter).join(' / ') : wire), kind: 'other', unread: 0, total: 0, parentId: parent ? imapFolderId(parent) : null, custom: true,
  });
  const delimiterOf = async (near?: string) => { const all = await list(); return all.find((f) => f.name === near)?.delimiter ?? all.find((f) => f.delimiter)?.delimiter ?? '/'; };
  return {
    async one(id, op) {
      const { folder, validity, uid } = parse(id);
      const box = await select(folder);
      if (box.validity !== validity) throw new InboxNotFound('the folder was renumbered');
      // a UID that is not there is answered OK by most servers (and changes nothing): ask first, so the person is told "not found" instead of a silent nothing
      if (!(await c.searchRange(uid, uid)).includes(uid)) throw new InboxNotFound('no such message');
      if (op.kind === 'read') { await c.setFlag(uid, '\\Seen', op.read); return {}; }
      if (op.kind === 'flag') { await c.setFlag(uid, '\\Flagged', op.flagged); return {}; }
      if (op.kind === 'archive') {
        const target = findArchiveFolder(await list());
        if (!target) throw new InboxUnsupported('This mailbox has no Archive folder.', 'no_archive');
        return move(folder, uid, target);
      }
      if (op.kind === 'delete') {
        const target = findTrashFolder(await list());
        if (!target) throw new InboxUnsupported('This mailbox has no Deleted Items or Trash folder, so nothing was deleted.', 'no_trash');
        if (target === folder) throw new InboxUnsupported('This mail is already in Deleted Items.', 'in_trash');
        return move(folder, uid, target);
      }
      const target = folderName(op.folderId);
      const f = (await list()).find((x) => x.name === target);
      if (!f || f.flags.some((x) => /^\\(noselect|nonexistent)$/i.test(x))) throw new InboxNotFound('no such folder');
      if (target === folder) return { from: imapFolderId(folder), to: imapFolderId(target), id };
      return move(folder, uid, target);
    },
    async folder(op) {
      const all = await list(true);
      if (op.kind === 'create') {
        const parent = op.parentId ? folderName(op.parentId) : null;
        if (parent && !all.some((f) => f.name === parent)) throw new InboxNotFound('no such folder');
        const d = await delimiterOf(parent ?? undefined);
        if (/[*%]/.test(op.name) || (!parent && /^inbox$/i.test(op.name.trim()))) throw new InboxUnsupported('That folder name cannot be used in this mailbox.', 'bad_name');
        if (op.name.includes(d)) throw new InboxUnsupported(`A folder name here cannot contain "${d}".`, 'bad_name');
        const wire = parent ? `${parent}${d}${encodeMailboxName(op.name)}` : encodeMailboxName(op.name);
        if (all.some((f) => f.name.toLowerCase() === wire.toLowerCase())) throw new InboxUnsupported('A folder of that name is already there.', 'folder_exists');
        await c.createFolder(wire);
        return asFolder(wire, { name: wire, delimiter: d, flags: [] }, parent);
      }
      const name = folderName(op.folderId);
      const f = all.find((x) => x.name === name);
      if (!f) throw new InboxNotFound('no such folder');
      if (kindOfFolder(f) !== 'other') throw new InboxUnsupported('This is one of your mailbox\'s own folders: it cannot be renamed or deleted.', 'default_folder');
      const parent = parentFolderName(f);
      if (op.kind === 'rename') {
        const d = f.delimiter ?? '/';
        if (/[*%]/.test(op.name) || (!parent && /^inbox$/i.test(op.name.trim()))) throw new InboxUnsupported('That folder name cannot be used in this mailbox.', 'bad_name');
        if (op.name.includes(d)) throw new InboxUnsupported(`A folder name here cannot contain "${d}".`, 'bad_name');
        const wire = parent ? `${parent}${d}${encodeMailboxName(op.name)}` : encodeMailboxName(op.name);
        if (wire !== name && all.some((x) => x.name.toLowerCase() === wire.toLowerCase())) throw new InboxUnsupported('A folder of that name is already there.', 'folder_exists');
        if (selected?.name === name) selected = null;
        await c.renameFolder(name, wire);
        return asFolder(wire, f, parent);
      }
      // IMAP DELETE removes the folder's mail for good: only an EMPTY folder with no folders inside is deleted
      const counts = await c.counts(name);
      if (counts.total > 0 || all.some((x) => x.name !== name && f.delimiter && x.name.startsWith(`${name}${f.delimiter}`))) throw new InboxUnsupported('Move or delete the mail and folders in this folder first: deleting it here would remove its mail for good.', 'folder_not_empty');
      if (selected?.name === name) selected = null;
      await c.deleteFolder(name);
      return null;
    },
    async close() { await c.logout(); },
  };
}

async function withSession<T>(db: Db | Tx, mailboxId: string, userId: string, o: InboxOptions, n: number, f: (s: Session) => Promise<T>): Promise<T> {
  const { store, mb } = await openForChange(db, mailboxId);
  const grant = userClick(userId);
  try {
    return await guardProvider(store, mb, { ...o, deadlineMs: deadlineFor(o, n) }, async () => {
      let s: Session;
      if (mb.provider === 'sample') throw new MailReadOnly('this is a sample mailbox: nothing in it can be changed');   // round 7.5
      if (mb.provider === 'microsoft') {
        const cfg = o.microsoft === undefined ? microsoftConfig() : o.microsoft;
        if (!cfg) throw new NotSetUp();
        s = graphSession(outlookFor(store, cfg, mb), grant);
      } else if (mb.provider === 'google') {
        const cfg = o.google === undefined ? googleConfig() : o.google;
        if (!cfg) throw new NotSetUp();
        s = gmailSession(gmailFor(store, cfg, mb), grant);
      } else {
        s = await imapSession(mb, o, grant);
      }
      try { return await f(s); } catch (e) { throw named(e); } finally { await s.close(); }
    });
  } catch (e) {
    if (e instanceof ManageDenied) throw new MailReadOnly('the provider refused the change');
    throw e;
  }
}

/** One change to one mail. Throws what went wrong (the route's plain answer). */
export async function manageMessage(db: Db | Tx, mailboxId: string, messageId: string, op: ManageOp, userId: string, o: InboxOptions = {}): Promise<ManageResult> {
  const [r] = await manageMany(db, mailboxId, [messageId], op, userId, o);
  if (!r!.ok) throw r!.error;
  return r!.result;
}

/**
 * The same change to several mails (the list's multi-select): each is done separately, in order, and one that fails does not stop the rest (its error is in its own row). Only a lost sign-in or a
 * refused grant stops the batch (it would refuse every one). Nothing is retried.
 */
export async function manageMany(db: Db | Tx, mailboxId: string, ids: string[], op: ManageOp, userId: string, o: InboxOptions = {}): Promise<ManyResult[]> {
  return withSession(db, mailboxId, userId, o, ids.length, async (s) => {
    const out: ManyResult[] = [];
    for (const id of ids) {
      try { out.push({ id, ok: true, result: await s.one(id, op) }); } catch (e) {
        // a refused grant on the FIRST mail is the mailbox's (read-only): the batch stops. Later, it is that one mail's (the provider refused it alone).
        // the mailbox's tier is 'manage' (checked above): a provider's 403 is about this mail (or the grant), reported per mail as read-only; the batch goes on
        if (e instanceof ManageDenied) { out.push({ id, ok: false, error: new MailReadOnly('the provider refused the change') }); continue; }
        if (stopsAll(e)) throw e;
        out.push({ id, ok: false, error: plain(e) });
      }
    }
    return out;
  });
}

/** Make, rename or delete one of the person's own folders. The answer is the folder as the list shows it (null after a delete). */
export async function manageFolder(db: Db | Tx, mailboxId: string, op: FolderOp, userId: string, o: InboxOptions = {}): Promise<InboxFolder | null> {
  return withSession(db, mailboxId, userId, o, 1, (s) => s.folder(op));
}
