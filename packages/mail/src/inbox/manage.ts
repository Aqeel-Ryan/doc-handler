import type { Db, Tx } from '@spot/db';
import { googleConfig, ManageDenied } from '../google.ts';
import type { ManageGrant } from '../grant.ts';
import { imapEndpoint, imapLogin } from '../imap-mailbox.ts';
import { openImap } from '../imap.ts';
import { microsoftConfig } from '../microsoft.ts';
import { gmailFor, NotSetUp, outlookFor } from '../sync/readers.ts';
import { pgStore, runnerFor } from '../sync/store.ts';
import { findArchiveFolder } from './imap.ts';
import { guardProvider, type InboxOptions } from './open.ts';
import { InboxNotFound, InboxUnsupported, MailNeedsReconnect, MailReadOnly } from './types.ts';

/**
 * THE ONLY WRITES OF THE INBOX (decision 31: a mail becomes read only when the person opens it or marks it). Exported as '@spot/mail/manage', imported only by the inbox write routes
 * (apps/api/src/modules/inbox): nothing the worker, the intake, Aqeel or a read route can reach. apps/api/test/no-auto-send.unit.test.ts keeps it so.
 *
 *   read / unread   IMAP UID STORE \Seen          Graph PATCH isRead          Gmail modify UNREAD
 *   flag / unflag   IMAP UID STORE \Flagged       Graph PATCH flag            Gmail modify STARRED
 *   archive         IMAP UID MOVE to \Archive     Graph move to "archive"     Gmail modify, remove INBOX
 *
 * Each needs the mailbox's `manage` tier (what was granted: Mail.ReadWrite, gmail.modify, an IMAP login used with write commands) and a personal mailbox: the common mailbox is shared, so
 * one person's click never changes its state for everyone. A mailbox connected for reading only answers MailReadOnly (the route's plain 409), and a provider that refuses with 403 answers the same.
 * Nothing is sent, deleted or sent to the Trash.
 */
export type ManageOp = { kind: 'read'; read: boolean } | { kind: 'flag'; flagged: boolean } | { kind: 'archive' };

/** The proof that a person's click asked for this. Only this file makes one. */
export const userClick = (userId: string): ManageGrant => ({ kind: 'user_click', userId });

export async function manageMessage(db: Db | Tx, mailboxId: string, messageId: string, op: ManageOp, userId: string, o: InboxOptions = {}): Promise<void> {
  const { run, known } = runnerFor(db, mailboxId);
  if (!(await known())) throw new InboxNotFound('no such mailbox');
  const store = pgStore(run);
  const mb = await store.load(mailboxId);
  if (!mb) throw new InboxNotFound('no such mailbox');
  if (mb.status !== 'connected') throw new MailNeedsReconnect(mb.status);
  if (mb.kind !== 'personal' || mb.mail_tier !== 'manage') throw new MailReadOnly('this mailbox is connected read-only');
  const grant = userClick(userId);
  try {
    await guardProvider(store, mb, o, async () => {
      if (mb.provider === 'microsoft') {
        const cfg = o.microsoft === undefined ? microsoftConfig() : o.microsoft;
        if (!cfg) throw new NotSetUp();
        const c = outlookFor(store, cfg, mb);
        if (op.kind === 'read') return c.manage(grant, { kind: 'read', id: messageId, read: op.read });
        if (op.kind === 'flag') return c.manage(grant, { kind: 'flag', id: messageId, flagged: op.flagged });
        return c.manage(grant, { kind: 'archive', id: messageId });
      }
      if (mb.provider === 'google') {
        const cfg = o.google === undefined ? googleConfig() : o.google;
        if (!cfg) throw new NotSetUp();
        const g = gmailFor(store, cfg, mb);
        if (!/^[A-Za-z0-9_-]{1,200}$/.test(messageId)) throw new InboxNotFound('bad id');
        if (op.kind === 'read') return g.manage(grant, messageId, op.read ? { remove: ['UNREAD'] } : { add: ['UNREAD'] });
        if (op.kind === 'flag') return g.manage(grant, messageId, op.flagged ? { add: ['STARRED'] } : { remove: ['STARRED'] });
        return g.manage(grant, messageId, { remove: ['INBOX'] });
      }
      const m = /^([A-Za-z0-9_-]{1,400})\.(\d{1,12})\.(\d{1,12})$/.exec(messageId);
      if (!m) throw new InboxNotFound('bad id');
      const folder = Buffer.from(m[1]!, 'base64url').toString('utf8');
      const c = await openImap(imapEndpoint(mb), imapLogin(mb), { ...(o.imap ?? {}), mayManage: true });
      try {
        const box = await c.selectForWrite(folder).catch(() => { throw new InboxNotFound('no such folder'); });
        if (box.uidValidity !== m[2]) throw new InboxNotFound('the folder was renumbered');
        const uid = Number(m[3]);
        if (op.kind === 'read') return await c.setFlag(uid, '\\Seen', op.read);
        if (op.kind === 'flag') return await c.setFlag(uid, '\\Flagged', op.flagged);
        const target = findArchiveFolder(await c.list());
        if (!target) throw new InboxUnsupported('This mailbox has no Archive folder.');
        return await c.moveOne(uid, target);
      } finally { await c.logout(); }
    });
  } catch (e) {
    if (e instanceof ManageDenied) throw new MailReadOnly('the provider refused the change');
    throw e;
  }
}
