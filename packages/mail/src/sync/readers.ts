import { decryptTokens, encryptTokens, Gmail, HistoryExpired, MailNotFound, ReconnectNeeded, type GoogleConfig } from '../google.ts';
import { imapEndpoint, imapLogin } from '../imap-mailbox.ts';
import { openImap, type FetchedMessage, type ImapClient, type ImapOptions } from '../imap.ts';
import { GraphHttpError, Outlook, type MicrosoftConfig, type OutlookMessageRef } from '../microsoft.ts';
import { buildMailItem, parseHeaderText, type MailItem } from './item.ts';
import type { PollStore, ReadRow } from './store.ts';

/**
 * How each provider is read. Read-only: GET calls to Gmail and Graph, EXAMINE and BODY.PEEK on IMAP (the clients refuse anything else).
 * Cursors (kept in mailbox.cursor, with mailbox.cursor_validity):
 *   Gmail     the history id; during the first read (a backfill from the window start) "bf:<history id at start>:<arrival ms of the last mail done>:<its id>".
 *             cursor_validity is the mailbox address: a different address behind the token means start again from the window start.
 *   Microsoft {"at": ISO arrival time of the newest mail done, "ids": [ids done at exactly that time]}. Graph has no mailbox-wide change feed.
 *   IMAP      the last INBOX UID done; cursor_validity is the UIDVALIDITY (a change means start again from the window start).
 * Starting again is safe: the handler is idempotent (the ledger's unique message key).
 */

export interface ProviderConfigs { google?: GoogleConfig | null; microsoft?: MicrosoftConfig | null; imap?: ImapOptions }

/** A mail that could not be turned into an item (too large, damaged). It is skipped, never allowed to block the mailbox. */
export class Unreadable extends Error {
  constructor(readonly reason: 'too_large' | 'damaged', msg: string) { super(msg); }
}
/** The provider's configuration is missing: nothing to read with. */
export class NotSetUp extends Error {}

export interface UnreadableMail { mailboxId: string; providerId: string; receivedAt: Date | null; reason: 'too_large' | 'damaged' }

/** What a reader may do. `deliver` runs the handler and saves the cursor; it returns false when the daily cap is reached. */
export interface ReadCtx {
  mb: ReadRow;
  windowStart: Date;
  canTake(): boolean;
  deliver(item: MailItem, cursor: string, validity: string | null): Promise<boolean>;
  /** A mail that is not delivered (before the window, or a skipped label) is passed over. */
  pass(cursor: string, validity: string | null): Promise<void>;
  unreadable(u: UnreadableMail): Promise<void>;
  /** The cap was reached before the end. */
  stopped(): void;
}

async function build(src: Parameters<typeof buildMailItem>[0]): Promise<MailItem> {
  try { return await buildMailItem(src); } catch (e) {
    const m = e instanceof Error ? e.message : '';
    throw new Unreadable(/too large|too many/.test(m) ? 'too_large' : 'damaged', m.slice(0, 120));
  }
}

const SKIP_LABELS = new Set(['DRAFT', 'SPAM', 'TRASH', 'CHAT']);

// ───────────────────────── Gmail ─────────────────────────

export function gmailFor(store: PollStore, cfg: GoogleConfig, mb: ReadRow): Gmail {
  if (!mb.token_ciphertext) throw new ReconnectNeeded('no stored token');
  return new Gmail(cfg, decryptTokens(mb.token_ciphertext, mb.id), (t) => store.saveTokens(mb.id, encryptTokens(t, mb.id)));
}

async function gmailItem(g: Gmail, mb: ReadRow, id: string): Promise<MailItem> {
  const msg = await g.raw(id);
  return build({ mailboxId: mb.id, provider: 'google', providerId: id, raw: msg.raw, threadKey: msg.threadId, receivedAt: msg.internalDate });
}

export async function fetchGoogle(store: PollStore, cfg: GoogleConfig, mb: ReadRow, id: string): Promise<MailItem | null> {
  try { return await gmailItem(gmailFor(store, cfg, mb), mb, id); } catch (e) {
    if (e instanceof MailNotFound) return null;
    throw e;
  }
}

const BACKFILL = /^bf:(\d+):(\d+):([\w,-]*)$/;

export async function readGoogle(c: ReadCtx, store: PollStore, cfg: GoogleConfig): Promise<{ cursor?: string; validity: string }> {
  const mb = c.mb;
  const g = gmailFor(store, cfg, mb);
  const profile = await g.profile();
  const address = profile.emailAddress.toLowerCase();
  let cursor = mb.cursor_validity && mb.cursor_validity !== address ? null : mb.cursor;
  const win = c.windowStart.getTime();

  // Normal reading: what the mailbox's history says arrived since the cursor.
  if (cursor && /^\d+$/.test(cursor)) {
    try {
      const h = await g.historySince(cursor);
      for (const ref of h.messages) {
        if (ref.labelIds?.some((l) => SKIP_LABELS.has(l))) continue;
        if (!c.canTake()) { c.stopped(); return { validity: address }; }
        try {
          const item = await gmailItem(g, mb, ref.id);
          if (item.receivedAt && item.receivedAt.getTime() < win) { await c.pass(ref.historyId, address); continue; }
          if (!(await c.deliver(item, ref.historyId, address))) { c.stopped(); return { validity: address }; }
        } catch (e) {
          if (e instanceof MailNotFound) { await c.pass(ref.historyId, address); continue; }   // gone again before it was read
          if (!(e instanceof Unreadable)) throw e;
          await c.unreadable({ mailboxId: mb.id, providerId: ref.id, receivedAt: null, reason: e.reason });
          await c.pass(ref.historyId, address);
        }
      }
      return { cursor: h.historyId, validity: address };
    } catch (e) {
      if (!(e instanceof HistoryExpired)) throw e;
      cursor = null;   // too old: read again from the window start
    }
  }

  // First read (or the history is gone): everything since the window start, oldest first. Progress is kept, so a cap or a failure resumes where it stopped.
  const bf = cursor?.match(BACKFILL);
  const startHistory = bf ? bf[1]! : profile.historyId;
  let resumeMs = bf ? Number(bf[2]) : 0;
  let doneIds = new Set((bf?.[3] ?? '').split(',').filter(Boolean));   // done at exactly resumeMs: Gmail times are to the millisecond, but two can still share one
  const from = new Date(Math.max(win, resumeMs - 1000));
  const refs = (await g.listSince(from, 5000)).reverse();
  for (const ref of refs) {
    if (!c.canTake()) { c.stopped(); return { validity: address }; }
    try {
      const item = await gmailItem(g, mb, ref.id);
      const at = item.receivedAt?.getTime() ?? 0;
      if (at < win || at < resumeMs || (at === resumeMs && doneIds.has(ref.id))) continue;   // before the window, or already done (the listing starts a second early)
      const ids = at === resumeMs ? [...doneIds, ref.id] : [ref.id];
      if (!(await c.deliver(item, `bf:${startHistory}:${at}:${ids.join(',')}`, address))) { c.stopped(); return { validity: address }; }
      if (at > resumeMs) { resumeMs = at; doneIds = new Set(ids); } else doneIds = new Set(ids);
    } catch (e) {
      if (e instanceof MailNotFound) continue;
      if (!(e instanceof Unreadable)) throw e;
      await c.unreadable({ mailboxId: mb.id, providerId: ref.id, receivedAt: null, reason: e.reason });
    }
  }
  return { cursor: startHistory, validity: address };
}

// ───────────────────────── Microsoft 365 ─────────────────────────

interface OutlookCursor { at: string; ids: string[] }
const readOutlookCursor = (s: string | null): OutlookCursor | null => {
  if (!s) return null;
  try {
    const c = JSON.parse(s) as OutlookCursor;
    return typeof c.at === 'string' && Array.isArray(c.ids) ? c : null;
  } catch { return null; }
};

export function outlookFor(store: PollStore, cfg: MicrosoftConfig, mb: ReadRow): Outlook {
  if (!mb.token_ciphertext) throw new ReconnectNeeded('no stored token');
  return new Outlook(cfg, decryptTokens(mb.token_ciphertext, mb.id), (t) => store.saveTokens(mb.id, encryptTokens(t, mb.id)), `${mb.tenant_id}:${mb.id}`);
}

async function outlookItem(o: Outlook, mb: ReadRow, id: string): Promise<MailItem> {
  const msg = await o.messageWithHeaders(id);
  // The headers Graph holds, in message order; else the transport headers property; the MIME's own headers are merged in behind them.
  const fromGraph: Record<string, string[]> = {};
  for (const h of msg.headers) (fromGraph[h.name.toLowerCase()] ??= []).push(h.value);
  const providerHeaders = Object.keys(fromGraph).length ? fromGraph : msg.transportHeaders ? parseHeaderText(msg.transportHeaders) : {};
  return build({ mailboxId: mb.id, provider: 'microsoft', providerId: id, raw: msg.raw, threadKey: msg.conversationId, receivedAt: msg.receivedAt, providerHeaders });
}

export async function fetchMicrosoft(store: PollStore, cfg: MicrosoftConfig, mb: ReadRow, id: string): Promise<MailItem | null> {
  try { return await outlookItem(outlookFor(store, cfg, mb), mb, id); } catch (e) {
    if (e instanceof GraphHttpError && e.status === 404) return null;
    throw e;
  }
}

export async function readMicrosoft(c: ReadCtx, store: PollStore, cfg: MicrosoftConfig): Promise<{ cursor?: string; validity: string }> {
  const mb = c.mb;
  const o = outlookFor(store, cfg, mb);
  const address = (await o.address()).toLowerCase();
  let cursor = mb.cursor_validity && mb.cursor_validity !== address ? null : readOutlookCursor(mb.cursor);
  const since = cursor && new Date(cursor.at) > c.windowStart ? new Date(cursor.at) : c.windowStart;
  const seen = new Set(cursor?.ids ?? []);
  const batch: OutlookMessageRef[] = (await o.listSince(since)).filter((r) => !(cursor && r.receivedAt.toISOString() === cursor.at && seen.has(r.id)));
  for (const ref of batch) {
    if (ref.receivedAt < c.windowStart) continue;   // never before the window the person chose
    if (!c.canTake()) { c.stopped(); break; }
    const at = ref.receivedAt.toISOString();
    const next: OutlookCursor = { at, ids: cursor?.at === at ? [...cursor.ids, ref.id] : [ref.id] };
    try {
      const item = await outlookItem(o, mb, ref.id);
      if (!(await c.deliver(item, JSON.stringify(next), address))) { c.stopped(); break; }
    } catch (e) {
      if (e instanceof GraphHttpError && e.status === 404) continue;   // moved or deleted since it was listed
      if (!(e instanceof Unreadable)) throw e;
      await c.unreadable({ mailboxId: mb.id, providerId: ref.id, receivedAt: ref.receivedAt, reason: e.reason });
      await c.pass(JSON.stringify(next), address);
    }
    cursor = next;
  }
  return { validity: address };
}

// ───────────────────────── IMAP ─────────────────────────

const INBOX = 'INBOX';
const FETCH_CHUNK = 100;
/** Mails larger than this are not read. */
export const MAX_MESSAGE_BYTES = 40 * 1024 * 1024;

async function metas(c: ImapClient, uids: number[]): Promise<FetchedMessage[]> {
  const out: FetchedMessage[] = [];
  for (let i = 0; i < uids.length; i += FETCH_CHUNK) out.push(...await c.fetch(uids.slice(i, i + FETCH_CHUNK), false));
  return out.sort((a, b) => a.uid - b.uid);
}

async function imapItem(c: ImapClient, mb: ReadRow, validity: string, uid: number, at: Date | null): Promise<MailItem | null> {
  const raw = (await c.fetch([uid], true))[0]?.body;
  if (!raw) return null;
  return build({ mailboxId: mb.id, provider: 'imap', providerId: `${validity}:${uid}`, raw, receivedAt: at });
}

export async function fetchImap(mb: ReadRow, providerId: string, opts: ImapOptions): Promise<MailItem | null> {
  const [validity, uidText] = providerId.split(':');
  const uid = Number(uidText);
  if (!validity || !Number.isInteger(uid) || uid < 1) return null;
  const c = await openImap(imapEndpoint(mb), imapLogin(mb), opts);
  try {
    const box = await c.examine(INBOX);
    if (box.uidValidity !== validity) return null;
    const meta = (await c.fetch([uid], false))[0];
    if (!meta || (meta.size ?? 0) > MAX_MESSAGE_BYTES) return null;
    return await imapItem(c, mb, validity, uid, meta.internalDate);
  } finally { await c.logout(); }
}

export async function readImap(c: ReadCtx, opts: ImapOptions): Promise<{ cursor?: string; validity: string }> {
  const mb = c.mb;
  // INTERNALDATE has whole seconds: compare against the window start rounded down to the second.
  const windowStart = new Date(Math.floor(c.windowStart.getTime() / 1000) * 1000);
  const client = await openImap(imapEndpoint(mb), imapLogin(mb), opts);
  try {
    const box = await client.examine(INBOX);
    const validity = box.uidValidity;
    const same = mb.cursor_validity === validity && mb.cursor != null;
    let cursor = same ? Number(mb.cursor) : 0;
    const uids = same ? await client.searchUids({ afterUid: cursor }) : await client.searchUids({ since: new Date(windowStart.getTime() - 86_400_000) });
    for (const m of await metas(client, uids)) {
      const pass = async () => { cursor = Math.max(cursor, m.uid); await c.pass(String(cursor), validity); };
      if (!m.internalDate || m.internalDate < windowStart) { await pass(); continue; }
      if ((m.size ?? 0) > MAX_MESSAGE_BYTES) {
        await c.unreadable({ mailboxId: mb.id, providerId: `${validity}:${m.uid}`, receivedAt: m.internalDate, reason: 'too_large' });
        await pass(); continue;
      }
      if (!c.canTake()) { c.stopped(); break; }
      try {
        const item = await imapItem(client, mb, validity, m.uid, m.internalDate);
        if (!item) { await pass(); continue; }
        cursor = Math.max(cursor, m.uid);
        if (!(await c.deliver(item, String(cursor), validity))) { c.stopped(); break; }
      } catch (e) {
        if (!(e instanceof Unreadable)) throw e;
        await c.unreadable({ mailboxId: mb.id, providerId: `${validity}:${m.uid}`, receivedAt: m.internalDate, reason: e.reason });
        await pass();
      }
    }
    return { cursor: String(cursor), validity };
  } finally { await client.logout(); }
}

/** How many mails the mailbox holds for the last `days` days: the count only, no mail is opened. */
export async function countImapSince(mb: ReadRow, since: Date, opts: ImapOptions): Promise<number> {
  const c = await openImap(imapEndpoint(mb), imapLogin(mb), opts);
  try {
    await c.examine(INBOX);
    return (await metas(c, await c.searchUids({ since: new Date(since.getTime() - 86_400_000) }))).filter((m) => m.internalDate && m.internalDate >= since && (m.size ?? 0) <= MAX_MESSAGE_BYTES).length;
  } finally { await c.logout(); }
}
