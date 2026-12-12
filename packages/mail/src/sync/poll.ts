import { assertMailReadable } from '../access.ts';
import type { Db, Tx } from '@spot/db';
import { googleConfig, ReconnectNeeded, type GoogleConfig } from '../google.ts';
import { MailProblem, type ImapOptions } from '../imap.ts';
import { backoffMinutes, readGate } from '../mailbox-core.ts';
import { microsoftConfig, type MicrosoftConfig } from '../microsoft.ts';
import type { MailItem } from './item.ts';
import { sampleMailItem } from '../inbox/sample.ts';
import {
  countImapSince, fetchGoogle, fetchImap, fetchMicrosoft, gmailFor, NotSetUp, outlookFor, Unreadable, readGoogle, readImap, readMicrosoft,
  type HeadSkip, type ReadCtx, type UnreadableMail,
} from './readers.ts';
import { pgStore, runnerFor, type PollStore, type ReadRow } from './store.ts';

/**
 * Reading mail from a connected mailbox and handing each mail, in memory, to a handler. Nothing is stored here but the mailbox row's own state
 * (cursor, daily counters, backoff, last error). Read-only on every provider. The mail text is never logged and never written to the database.
 */

export type MailHandler = (item: MailItem) => Promise<void>;

export interface PollOptions {
  now?: Date;
  /** Provider settings; by default read from the environment (googleConfig(), microsoftConfig()). null = not set up. */
  google?: GoogleConfig | null;
  microsoft?: MicrosoftConfig | null;
  /** IMAP network options (tests give their own certificate). */
  imap?: ImapOptions;
  /** A mail that could not be read at all (too large, damaged) is skipped so it never blocks the mailbox; this says which, without its text. */
  /** The sorter's first look from Gmail headers alone: true = ordinary, do not fetch the full mail (see HeadSkip). */
  headSkip?: HeadSkip;
  onUnreadable?: (u: UnreadableMail) => Promise<void> | void;
}

export type PollStop = 'not_found' | 'not_active' | 'preview' | 'paused' | 'backoff' | 'cap' | 'not_set_up' | 'reconnect' | 'error' | 'handler';

export interface PollResult {
  /** Mails the handler finished with in this pass. */
  delivered: number;
  /** Why the pass ended early, or null when it read everything there was. */
  stoppedBy: PollStop | null;
  /** Mails passed over because they could not be read (too large or damaged). */
  unreadable: number;
}

/** After this many failed reads in a row (server down, network) an IMAP mailbox shows "Reconnect needed". */
export const FAILURES_BEFORE_RECONNECT = 5;
/** IMAP problems only a person can fix: not retried by themselves. */
const NEEDS_PERSON = new Set(['auth', 'imap_disabled', 'certificate', 'blocked', 'tls_required']);
export const CAP_NOTE = 'Daily limit reached; reading continues tomorrow.';

class HandlerFailed extends Error {}

const clock = (o: PollOptions) => o.now ?? new Date();
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Reads the mail that arrived in one mailbox since its cursor, oldest first, and awaits `handler(item)` for each.
 *
 *  - The cursor moves only after the handler returned for that mail. If the handler throws, the pass stops there (stoppedBy 'handler'), the failure
 *    backs the mailbox off like any other, and the same mail is delivered again next time. So the handler must be idempotent (the ledger's unique message key).
 *  - Never before `window_start`. The first poll of a mailbox starts there; a mailbox without a window starts now (and the window is saved).
 *  - `sync_state = 'preview'` reads NOTHING (as before): the dry run is countRecentMail(), which only counts. Nothing is delivered until Start.
 *  - Skipped without contacting the provider: not connected, paused, in backoff, over its daily cap (stoppedBy 'cap', last_error says why, it continues the next UTC day).
 *  - daily_cap / daily_count / daily_date count the mails delivered per UTC day.
 *  - A failure backs off 1, 2, 4 ... 60 minutes. A grant the provider refused marks the mailbox 'reconnect_needed' with a plain reason.
 *
 * `db` is a pool (each step is a short transaction of its own; the company is found through mailbox_registry) or a transaction already inside the company
 * (then the state is saved when the caller commits: prefer the pool).
 */
export async function pollMailbox(db: Db | Tx, mailboxId: string, handler: MailHandler, opts: PollOptions = {}): Promise<PollResult> {
  const { run, known } = runnerFor(db, mailboxId);
  if (!(await known())) return { delivered: 0, stoppedBy: 'not_found', unreadable: 0 };
  return pollWithStore(pgStore(run), mailboxId, handler, opts);
}

/** The same, over any store of the mailbox state (the database's, or a test's). */
export async function pollWithStore(store: PollStore, mailboxId: string, handler: MailHandler, opts: PollOptions = {}): Promise<PollResult> {
  const now = clock(opts);
  const res: PollResult = { delivered: 0, stoppedBy: null, unreadable: 0 };
  const mb = await store.load(mailboxId);
  if (!mb) return { ...res, stoppedBy: 'not_found' };
  if (mb.provider === 'sample') return { ...res, stoppedBy: 'not_active' };   // round 7.5: a sample mailbox is never polled; its made-up mail is served by the sample port only
  const gate = readGate(mb, now);
  if (gate === 'not_active') return { ...res, stoppedBy: mb.status === 'connected' && mb.sync_state === 'preview' ? 'preview' : 'not_active' };
  if (gate) return { ...res, stoppedBy: gate };

  const today = dayOf(now);
  let used = mb.daily_day === today ? mb.daily_count : 0;
  if (used >= mb.daily_cap) {
    await store.note(mailboxId, CAP_NOTE);
    return { ...res, stoppedBy: 'cap' };
  }
  const google = opts.google === undefined ? googleConfig() : opts.google;
  const microsoft = opts.microsoft === undefined ? microsoftConfig() : opts.microsoft;
  if ((mb.provider === 'google' && !google) || (mb.provider === 'microsoft' && !microsoft)) return { ...res, stoppedBy: 'not_set_up' };

  // No window yet (a mailbox never started with a chosen window): it starts now, and stays so.
  if (!mb.window_start) { await store.setWindow(mailboxId, now); mb.window_start = now; }
  const windowStart = new Date(mb.window_start);

  let capped = false;
  const ctx: ReadCtx = {
    mb, windowStart,
    canTake: () => used < mb.daily_cap,
    stopped: () => { capped = true; },
    async deliver(item, cursor, validity) {
      if (used >= mb.daily_cap) return false;
      try { await handler(item); } catch { throw new HandlerFailed('handler failed'); }
      used++;
      res.delivered++;
      await store.progress(mailboxId, { cursor, validity, count: used, day: today });
      return true;
    },
    pass: (cursor, validity) => store.progress(mailboxId, { cursor, validity, count: used, day: today }),
    async unreadable(u) { res.unreadable++; await opts.onUnreadable?.(u); },
  };

  try {
    let end: { cursor?: string; validity: string | null };
    if (mb.provider === 'google') end = await readGoogle(ctx, store, google!, opts.headSkip);
    else if (mb.provider === 'microsoft') end = await readMicrosoft(ctx, store, microsoft!);
    else end = await readImap(ctx, opts.imap ?? {});
    await store.done(mailboxId, {
      cursor: capped ? undefined : end.cursor, validity: end.validity, count: used, day: today, now,
      lastError: capped ? CAP_NOTE : res.unreadable ? `${res.unreadable} mail(s) could not be read (too large or damaged) and were skipped.` : null,
    });
    if (capped) res.stoppedBy = 'cap';
  } catch (e) {
    if (e instanceof ReconnectNeeded) {
      const who = mb.provider === 'google' ? 'Google' : 'Microsoft';
      await store.reconnect(mailboxId, { reason: 'auth', lastError: `${who} asked to sign in again.` });
      return { ...res, stoppedBy: 'reconnect' };
    }
    if (e instanceof MailProblem && NEEDS_PERSON.has(e.kind)) {
      await store.reconnect(mailboxId, { reason: e.kind, lastError: e.message });
      return { ...res, stoppedBy: 'reconnect' };
    }
    const failures = mb.failures + 1;
    if (mb.provider === 'imap' && !(e instanceof HandlerFailed) && failures >= FAILURES_BEFORE_RECONNECT) {
      await store.reconnect(mailboxId, { reason: 'unreachable', failures, lastError: `MARSA could not reach the mail server ${failures} times in a row. Check the server details, then press Try again.` });
      return { ...res, stoppedBy: 'reconnect' };
    }
    const minutes = backoffMinutes(failures);
    // The message is generic on purpose: provider errors can echo request details, and nothing of a mail may land in the row.
    const lastError = e instanceof HandlerFailed
      ? `A mail could not be processed (attempt ${failures}); trying again in ${minutes} min.`
      : `Could not read mail (attempt ${failures}); trying again in ${minutes} min.`;
    await store.failed(mailboxId, { failures, until: new Date(now.getTime() + minutes * 60_000), lastError });
    return { ...res, stoppedBy: e instanceof HandlerFailed ? 'handler' : 'error' };
  }
  return res;
}

export interface FetchOptions { google?: GoogleConfig | null; microsoft?: MicrosoftConfig | null; imap?: ImapOptions }

/**
 * One mail again, on demand (the "Show mail" and "make an RFQ from it" of a triage card), by the providerId the item carried. Never stored.
 * Null when the mailbox no longer has it (deleted, moved to another folder, IMAP folder rebuilt) or is not connected. Works for a paused mailbox
 * (a person asked). A grant the provider refused marks the mailbox 'reconnect_needed' and throws ReconnectNeeded, so the screen can say so.
 */
export async function fetchOriginal(db: Db | Tx, mailboxId: string, providerId: string, opts: FetchOptions = {}): Promise<MailItem | null> {
  const { run, known } = runnerFor(db, mailboxId);
  if (!(await known())) return null;
  await assertMailReadable(db, mailboxId);   // decision 74
  return fetchWithStore(pgStore(run), mailboxId, providerId, opts);
}

export async function fetchWithStore(store: PollStore, mailboxId: string, providerId: string, opts: FetchOptions = {}): Promise<MailItem | null> {
  const mb = await store.load(mailboxId);
  if (!mb || mb.status !== 'connected' || !providerId) return null;
  const google = opts.google === undefined ? googleConfig() : opts.google;
  const microsoft = opts.microsoft === undefined ? microsoftConfig() : opts.microsoft;
  if (mb.provider === 'sample') return sampleMailItem(mailboxId, providerId);   // round 7.5: made-up mail held in code
  try {
    if (mb.provider === 'google') { if (!google) throw new NotSetUp(); return await fetchGoogle(store, google, mb, providerId); }
    if (mb.provider === 'microsoft') { if (!microsoft) throw new NotSetUp(); return await fetchMicrosoft(store, microsoft, mb, providerId); }
    return await fetchImap(mb, providerId, opts.imap ?? {});
  } catch (e) {
    if (e instanceof ReconnectNeeded) {
      await store.reconnect(mailboxId, { reason: 'auth', lastError: `${mb.provider === 'google' ? 'Google' : 'Microsoft'} asked to sign in again.` });
      throw e;
    }
    if (e instanceof MailProblem && NEEDS_PERSON.has(e.kind)) {
      await store.reconnect(mailboxId, { reason: e.kind, lastError: e.message });
      throw e;
    }
    // A mail too large or damaged to read is, for a person asking, a mail that cannot be shown.
    if (e instanceof Unreadable) return null;
    throw e;
  }
}

/**
 * The dry run of a mailbox still in preview: how many mails it holds for the last `days` days. Counts only: no mail is opened, nothing is stored, no cursor moves.
 * Null when the mailbox is not connected or its provider is not set up.
 */
export async function countRecentMail(db: Db | Tx, mailboxId: string, days = 14, opts: FetchOptions = {}): Promise<number | null> {
  const { run, known } = runnerFor(db, mailboxId);
  if (!(await known())) return null;
  const store = pgStore(run);
  const mb: ReadRow | null = await store.load(mailboxId);
  if (!mb || mb.status !== 'connected') return null;
  if (mb.provider === 'sample') return null;
  const since = new Date(Date.now() - days * 86_400_000);
  const google = opts.google === undefined ? googleConfig() : opts.google;
  const microsoft = opts.microsoft === undefined ? microsoftConfig() : opts.microsoft;
  if (mb.provider === 'google') return google ? (await gmailFor(store, google, mb).listSince(since, 10_000)).length : null;
  if (mb.provider === 'microsoft') return microsoft ? (await outlookFor(store, microsoft, mb).listSince(since, 10_000)).length : null;
  return countImapSince(mb, since, opts.imap ?? {});
}
