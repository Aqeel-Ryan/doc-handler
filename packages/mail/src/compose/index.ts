import type { Db, Tx } from '@spot/db';
import { googleConfig } from '../google.ts';
import type { ComposeGrant } from '../grant.ts';
import { microsoftConfig } from '../microsoft.ts';
import { guardProvider, portFor, type InboxOptions } from '../inbox/open.ts';
import { InboxNotFound, MailNeedsReconnect, MailReadOnly, type MailReadPort } from '../inbox/types.ts';
import { gmailFor, NotSetUp, outlookFor } from '../sync/readers.ts';
import { pgStore, runnerFor, type ReadRow } from '../sync/store.ts';
import { GmailStore } from './gmail.ts';
import { GraphCompose } from './graph.ts';
import { ImapStore } from './imap.ts';
import { MimeCompose } from './mime-compose.ts';
import type { FooterContext, FooterObjects } from './footer.ts';
import type { ComposePort } from './types.ts';

export * from './types.ts';
export { applyFooter, FooterUnavailable, type FooterContext, type FooterDraftKind, type FooterObjects, type InlineImage, type MailParts } from './footer.ts';
export { COMMON_CC_DEFAULT, ccCommonByDefault } from './cc.ts';
export { bodyParts, checkPatch, firstDraft, plainTextOf } from './build.ts';
export { replySubject, forwardSubject, replyRecipients, stripPrefixes } from './build.ts';
export { withoutBcc, findDraftsFolder } from './imap.ts';

/**
 * '@spot/mail/compose': composing ordinary mail from a person's OWN mailbox (step 3c). Imported only by the inbox compose routes (apps/api/src/modules/inbox/compose.controller.ts); nothing the worker,
 * the intake, Aqeel or a read route can reach (apps/api/test/no-auto-send.unit.test.ts keeps it so). A port is opened per request and forgotten: no draft, address or text is kept.
 *
 * Needs a personal mailbox connected with the manage tier (the person allowed MARSA to manage their mail: Mail.ReadWrite + Mail.Send, gmail.modify, or the IMAP opt-in). A mailbox on the read tier
 * answers MailReadOnly (the route's plain 409 "allow managing mail first"); the common mailbox never composes.
 */

/** The proof that a person's click asked for this. Only this file makes one. */
const composeClick = (userId: string): ComposeGrant => ({ kind: 'compose_click', userId });

/** The provider settings and the IMAP certificate for the fakes: the same as for reading. */
export type ComposeOptions = InboxOptions & { /** The private object store the footer's logo is read from (the API gives its guarded store). */ footerObjects?: FooterObjects | null };

/** The sending mailbox's facts the route needs besides the port. */
export interface ComposeMailbox { id: string; address: string; provider: 'google' | 'microsoft' | 'imap' | 'sample'; sendAllowed: boolean; sendPaused: boolean }

function composePortFor(store: ReturnType<typeof pgStore>, mb: ReadRow, userId: string, o: ComposeOptions, footer: FooterContext): ComposePort {
  const grant = composeClick(userId);
  if (mb.provider === 'sample') throw new MailReadOnly('this is a sample mailbox: nothing is composed or sent from it');   // round 7.5: nothing leaves a sample company
  if (mb.provider === 'microsoft') {
    const cfg = o.microsoft === undefined ? microsoftConfig() : o.microsoft;
    if (!cfg) throw new NotSetUp();
    return new GraphCompose(outlookFor(store, cfg, mb), mb.id, mb.address, grant, userId, footer);
  }
  if (mb.provider === 'google') {
    const cfg = o.google === undefined ? googleConfig() : o.google;
    if (!cfg) throw new NotSetUp();
    return new MimeCompose('google', mb.id, mb.address, new GmailStore(gmailFor(store, cfg, mb), grant), userId, footer);
  }
  return new MimeCompose('imap', mb.id, mb.address, new ImapStore(mb, o.imap ?? {}, mb.address, userId), userId, footer);
}

/**
 * Runs `f` with the compose port of the person's own manage-tier mailbox. `mailbox` is where it sends from. Throws MailNeedsReconnect (not connected), MailReadOnly (not the manage tier, or a common mailbox),
 * InboxNotFound (no such mailbox). Provider failures are mapped as for reading (MailUnavailable, MailNeedsReconnect). Nothing is sent by opening a port: only `sendDraft` does, and the route calls it after a click.
 */
export async function withComposePort<T>(db: Db | Tx, mailboxId: string, userId: string, o: ComposeOptions, f: (port: ComposePort, mb: ComposeMailbox, read: MailReadPort) => Promise<T>): Promise<T> {
  const { run, known } = runnerFor(db, mailboxId);
  if (!(await known())) throw new InboxNotFound('no such mailbox');
  const store = pgStore(run);
  const mb = await store.load(mailboxId);
  if (!mb) throw new InboxNotFound('no such mailbox');
  if (mb.status !== 'connected') throw new MailNeedsReconnect(mb.status);
  if (mb.kind !== 'personal' || mb.user_id !== userId || mb.mail_tier !== 'manage') throw new MailReadOnly('this mailbox is not allowed to manage mail');
  return guardProvider(store, mb, o, async () => f(composePortFor(store, mb, userId, o, { run, objects: o.footerObjects ?? null }), { id: mb.id, address: mb.address, provider: mb.provider, sendAllowed: mb.send_allowed, sendPaused: mb.send_paused }, portFor(store, mb, o)));
}
