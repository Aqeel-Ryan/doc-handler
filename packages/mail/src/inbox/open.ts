import { assertMailReadable } from '../access.ts';
import type { Db, Tx } from '@spot/db';
import { googleConfig, ManageDenied, ReconnectNeeded } from '../google.ts';
import { MailProblem } from '../imap.ts';
import { microsoftConfig, GraphHttpError } from '../microsoft.ts';
import type { FetchOptions } from '../sync/poll.ts';
import { gmailFor, NotSetUp, outlookFor } from '../sync/readers.ts';
import { pgStore, runnerFor, type PollStore, type ReadRow } from '../sync/store.ts';
import { GmailPort } from './gmail.ts';
import { GraphPort } from './graph.ts';
import { ImapPort } from './imap.ts';
import { SamplePort } from './sample.ts';
import { MailNeedsReconnect, MailUnavailable, InboxNotFound, type MailReadPort } from './types.ts';

/**
 * Opens the live read port for one mailbox, runs one request against it, and lets everything go. Nothing here is kept between requests: no cache, no connection, no copy of mail.
 * The mailbox row is read (its tokens or password open the provider's door); nothing of a mail is written anywhere.
 *
 * What goes wrong, and what the person is told (apps/api maps these to plain answers in English and Arabic):
 *   MailNeedsReconnect  the provider refused the sign-in: the mailbox is marked "reconnect needed" (as fetchOriginal does) and the person is told to connect it again.
 *   MailUnavailable     the provider is down, slow (a per-request deadline of INBOX_DEADLINE_MS, default 25 s) or not set up: "could not reach your mailbox, try again"; the mail is not lost.
 *   InboxNotFound       the mail, folder or attachment is no longer there.
 */
export interface InboxOptions extends FetchOptions {
  /** The most one request may take, in ms. */
  deadlineMs?: number;
}

const NEEDS_PERSON = new Set(['auth', 'imap_disabled', 'certificate', 'blocked', 'tls_required']);
const deadline = (o: InboxOptions) => o.deadlineMs ?? (Number(process.env.INBOX_DEADLINE_MS) || 25_000);

export function portFor(store: PollStore, mb: ReadRow, o: InboxOptions): MailReadPort {
  if (mb.provider === 'sample') return new SamplePort();   // round 7.5: a sample company's mailbox is made-up mail held in code; no provider is contacted
  if (mb.provider === 'google') {
    const cfg = o.google === undefined ? googleConfig() : o.google;
    if (!cfg) throw new NotSetUp();
    return new GmailPort(gmailFor(store, cfg, mb));
  }
  if (mb.provider === 'microsoft') {
    const cfg = o.microsoft === undefined ? microsoftConfig() : o.microsoft;
    if (!cfg) throw new NotSetUp();
    return new GraphPort(outlookFor(store, cfg, mb), cfg.apiBase);
  }
  return new ImapPort(mb, o.imap ?? {});
}

/** The error mapping every inbox call shares (reads and the writes of manage.ts). `InboxNotFound` and `MailReadOnly`-style errors pass through untouched. */
export async function guardProvider<T>(store: PollStore, mb: ReadRow, o: InboxOptions, f: () => Promise<T>): Promise<T> {
  const ms = deadline(o);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      f(),
      new Promise<never>((_r, reject) => { timer = setTimeout(() => reject(new MailUnavailable('the mail provider did not answer in time')), ms); }),
    ]);
  } catch (e) {
    if (e instanceof ReconnectNeeded) {
      await store.reconnect(mb.id, { reason: 'auth', lastError: `${mb.provider === 'google' ? 'Google' : 'Microsoft'} asked to sign in again.` });
      throw new MailNeedsReconnect('sign in again');
    }
    if (e instanceof MailProblem && NEEDS_PERSON.has(e.kind)) {
      await store.reconnect(mb.id, { reason: e.kind, lastError: e.message });
      throw new MailNeedsReconnect(e.message);
    }
    if (e instanceof InboxNotFound || e instanceof MailUnavailable || e instanceof MailNeedsReconnect || e instanceof ManageDenied) throw e;
    if (e instanceof GraphHttpError && e.status === 404) throw new InboxNotFound('not found');
    if (e instanceof MailProblem || e instanceof NotSetUp || e instanceof GraphHttpError || e instanceof TypeError || (e as { name?: string })?.name === 'TimeoutError' || (e as { name?: string })?.name === 'AbortError' || /^(Gmail|Graph) /.test((e as Error)?.message ?? '')) {
      throw new MailUnavailable('the mail provider could not be reached');
    }
    throw e;
  } finally { clearTimeout(timer); }
}

/**
 * Runs `f` with the live read port of a connected mailbox. `mailbox` (row fields the caller may use: kind, tier, address) is passed along. Works for a paused mailbox: a person asked.
 * Throws MailNeedsReconnect when the mailbox is not connected.
 */
export async function withMailPort<T>(db: Db | Tx, mailboxId: string, o: InboxOptions, f: (port: MailReadPort, mb: ReadRow) => Promise<T>): Promise<T> {
  const { run, known } = runnerFor(db, mailboxId);
  if (!(await known())) throw new InboxNotFound('no such mailbox');
  await assertMailReadable(db, mailboxId);   // decision 74: no read from the provider once the company's access has ended
  const store = pgStore(run);
  const mb = await store.load(mailboxId);
  if (!mb) throw new InboxNotFound('no such mailbox');
  if (mb.status !== 'connected') throw new MailNeedsReconnect(mb.status);
  return guardProvider(store, mb, o, async () => f(portFor(store, mb, o), mb));
}
