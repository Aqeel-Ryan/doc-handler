import { addressParser, decodeWords } from 'postal-mime';
import { imapEndpoint, imapLogin, type ImapMailboxRow } from '../imap-mailbox.ts';
import { decodeMailboxName, findSentFolder, openImap, quoteImap, type Folder, type ImapClient, type ImapOptions } from '../imap.ts';
import { parseRawHeaders } from '../sync/item.ts';
import { composeMessage, parseForInbox, pickAttachment, previewFromPartial } from './mime.ts';
import {
  bulkHeadersOf, CHANGES_NEWEST, InboxNotFound, InboxTooLarge, LIMITS, openToken, sealToken, sortPage, type InboxChanges,
  type FolderKind, type GetOptions, type InboxAddress, type InboxAttachmentBytes, type InboxConversation, type InboxFolder, type InboxMessage, type InboxMessageSummary, type InboxPage, type ListOptions, type MailReadPort,
} from './types.ts';

/**
 * The inbox read port for an IMAP mailbox. READ-ONLY on the wire: folders are opened with EXAMINE (never SELECT), bodies and parts with BODY.PEEK (never BODY[]), and the client's
 * command door refuses everything else (imap.ts assertImapCommandAllowed), so \Seen is never set by reading. The preview is the first bytes of the text part (BODY.PEEK[TEXT]<0.N>).
 * Ids: a folder id is the folder name in base64url; a message id is `<folder>.<UIDVALIDITY>.<UID>` (a UIDVALIDITY that changed is a message that is gone); a thread id is the
 * root Message-ID in base64url (the first of References, else In-Reply-To, else the mail's own Message-ID). A conversation is found with SEARCH on those headers in the Inbox and the
 * Sent folder, because IMAP THREAD is not on every server. A paging cursor is the lowest UID of the previous page (the list is newest first, by UID, the mailbox's own order).
 */
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const unb64 = (s: string) => Buffer.from(s, 'base64url').toString('utf8');
const ids = (v: string | undefined) => (v ? [...v.matchAll(/<[^<>\s]+>/g)].map((m) => m[0]) : []);

export const imapFolderId = (name: string) => b64(name);
export const imapMessageId = (folder: string, validity: string, uid: number) => `${b64(folder)}.${validity}.${uid}`;

function parseMessageId(id: string): { folder: string; validity: string; uid: number } {
  const m = /^([A-Za-z0-9_-]{1,400})\.(\d{1,12})\.(\d{1,12})$/.exec(id);
  if (!m) throw new InboxNotFound('bad id');
  return { folder: unb64(m[1]!), validity: m[2]!, uid: Number(m[3]) };
}

export const kindOfFolder = (f: Folder): FolderKind => {
  const flags = f.flags.map((x) => x.toLowerCase());
  if (f.name.toUpperCase() === 'INBOX') return 'inbox';
  if (flags.includes('\\sent')) return 'sent';
  if (flags.includes('\\drafts')) return 'drafts';
  if (flags.includes('\\trash')) return 'trash';
  if (flags.includes('\\junk')) return 'junk';
  if (flags.includes('\\archive')) return 'archive';
  if (flags.includes('\\flagged')) return 'starred';
  const n = f.name.toLowerCase();
  if (/^(sent|sent items|sent mail|sent messages)$/.test(n)) return 'sent';
  if (n === 'drafts') return 'drafts';
  if (/^(trash|deleted items|deleted messages)$/.test(n)) return 'trash';
  if (/^(junk|spam|junk email|junk e-mail)$/.test(n)) return 'junk';
  if (/^archives?$/.test(n)) return 'archive';
  return 'other';
};

/** The folder a message is archived to: SPECIAL-USE \Archive, else one named Archive or Archives. */
export function findArchiveFolder(folders: Folder[]): string | null {
  const ok = (f: Folder) => !f.flags.some((x) => /^\\(noselect|nonexistent)$/i.test(x));
  return (folders.find((f) => ok(f) && f.flags.some((x) => x.toLowerCase() === '\\archive')) ?? folders.find((f) => ok(f) && /^archives?$/i.test(f.name)))?.name ?? null;
}

/** The folder that holds deleted mail: SPECIAL-USE \Trash, else one named Trash, Deleted Items or Deleted Messages. */
export function findTrashFolder(folders: Folder[]): string | null {
  const ok = (f: Folder) => !f.flags.some((x) => /^\\(noselect|nonexistent)$/i.test(x));
  return (folders.find((f) => ok(f) && f.flags.some((x) => x.toLowerCase() === '\\trash')) ?? folders.find((f) => ok(f) && /^(trash|deleted items|deleted messages)$/i.test(f.name)))?.name ?? null;
}

/** The folder a folder sits in (by the server's hierarchy delimiter), or null at the top. */
export function parentFolderName(f: Folder): string | null {
  if (!f.delimiter) return null;
  const at = f.name.lastIndexOf(f.delimiter);
  return at > 0 ? f.name.slice(0, at) : null;
}

const ymd = (s: string): Date => new Date(`${s}T00:00:00Z`);
const imapDay = (d: Date) => `${d.getUTCDate()}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]}-${d.getUTCFullYear()}`;
/** One search word as an IMAP string: quoted when it is printable ASCII, else a UTF-8 literal. */
const word = (v: string): string | Buffer => quoteImap(v) ?? Buffer.from(v, 'utf8');

/**
 * The SEARCH keys for a list's filter and search fields, built here only (the person's words are always quoted or sent as literals, never as keys).
 * "Has files" is a header test (Content-Type multipart/mixed), the same sign the list row uses; IMAP has no search key for it.
 */
export function imapCriteria(o: ListOptions): Array<string | Buffer> {
  const out: Array<string | Buffer> = [];
  const add = (key: string, v: string) => { const w = word(v.replace(/[\r\n]+/g, ' ').trim().slice(0, LIMITS.searchChars)); out.push(...(Buffer.isBuffer(w) ? [key, w] : [`${key} ${w}`])); };
  if (o.filter === 'unread') out.push('UNSEEN');
  if (o.filter === 'flagged') out.push('FLAGGED');
  if (o.filter === 'to_me' && o.me) add('TO', o.me);
  if (o.filter === 'has_files' || o.search?.hasFiles) out.push('HEADER Content-Type "multipart/mixed"');
  if (o.search?.from) add('FROM', o.search.from);
  if (o.search?.to) add('TO', o.search.to);
  if (o.search?.subject) add('SUBJECT', o.search.subject);
  if (o.search?.after) out.push(`SINCE ${imapDay(ymd(o.search.after))}`);
  if (o.search?.before) out.push(`BEFORE ${imapDay(new Date(ymd(o.search.before).getTime() + 86_400_000))}`);
  const term = (o.q ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, LIMITS.searchChars);
  if (term) { const w = word(term); out.push(...(Buffer.isBuffer(w) ? ['OR OR SUBJECT', w, 'FROM', w, 'BODY', w] : [`OR OR SUBJECT ${w} FROM ${w} BODY ${w}`])); }
  return out;
}
const SORT_KEY: Record<string, string> = { date: 'ARRIVAL', from: 'FROM', subject: 'SUBJECT', size: 'SIZE' };

function from(v: string | undefined): InboxAddress | null {
  if (!v) return null;
  const a = addressParser(decodeWords(v), { flatten: true })[0];
  const address = (a?.address ?? '').trim().toLowerCase();
  return address ? { name: a?.name?.trim() || null, address } : null;
}

export class ImapPort implements MailReadPort {
  readonly provider = 'imap' as const;
  constructor(private readonly mb: ImapMailboxRow, private readonly opts: ImapOptions = {}) {}

  private open(): Promise<ImapClient> { return openImap(imapEndpoint(this.mb), imapLogin(this.mb), { ...this.opts, mayManage: false, mayAppend: false }); }

  private async with<T>(f: (c: ImapClient) => Promise<T>): Promise<T> {
    const c = await this.open();
    try { return await f(c); } finally { await c.logout(); }
  }

  async folders(): Promise<InboxFolder[]> {
    return this.with(async (c) => {
      const out: InboxFolder[] = [];
      const all = await c.list();
      const names = new Set(all.map((x) => x.name));
      for (const f of all.filter((x) => !x.flags.some((y) => /^\\(noselect|nonexistent)$/i.test(y))).slice(0, 60)) {
        const n = await c.counts(f.name).catch(() => null);
        const parent = parentFolderName(f);
        const shown = decodeMailboxName(f.delimiter ? f.name.split(f.delimiter).join(' / ') : f.name);
        const kind = kindOfFolder(f);
        if (n) out.push({ id: imapFolderId(f.name), name: shown, kind, unread: n.unread, total: n.total, parentId: parent && names.has(parent) ? imapFolderId(parent) : null, custom: kind === 'other' });
      }
      return out;
    });
  }

  private async summaries(c: ImapClient, folder: string, validity: string, uids: number[]): Promise<InboxMessageSummary[]> {
    const rows = await c.fetchForList(uids, 1500);
    const byUid = new Map(rows.map((r) => [r.uid, r]));
    const out: InboxMessageSummary[] = [];
    for (const uid of uids) {
      const r = byUid.get(uid);
      if (!r) continue;
      const h = r.header ? parseRawHeaders(r.header) : {};
      const own = ids(h['message-id']?.[0])[0] ?? null;
      const root = ids(h.references?.[0])[0] ?? ids(h['in-reply-to']?.[0])[0] ?? own;
      const bulk = bulkHeadersOf((n) => h[n]);
      out.push({
        ...(bulk ? { bulk } : {}),
        id: imapMessageId(folder, validity, uid), threadId: root ? b64(root) : null, folderId: imapFolderId(folder),
        subject: decodeWords(h.subject?.[0] ?? ''), from: from(h.from?.[0]),
        preview: r.header && r.text ? await previewFromPartial(r.header, r.text) : '',
        receivedAt: r.internalDate ? r.internalDate.toISOString() : null,
        hasAttachments: /multipart\/(mixed|signed)/i.test(h['content-type']?.[0] ?? ''),
        ...(r.size !== null && r.size !== undefined ? { size: r.size } : {}),
        read: r.flags.some((x) => x.toLowerCase() === '\\seen'), flagged: r.flags.some((x) => x.toLowerCase() === '\\flagged'),
      });
    }
    return out;
  }

  /**
   * The list. Plain (the folder, newest first): a window of UIDs. With a filter, search fields or another order: UID SORT when the server offers it (the whole folder ordered by the server, the
   * cursor an offset), else UID SEARCH and the page ordered here (`sortedBy: 'page'`). IMAP has no search across folders: `scope` is always 'folder'.
   */
  async list(folderId: string, o: ListOptions = {}): Promise<InboxPage> {
    const folder = unb64(folderId);
    if (!folder || folder.length > 300) throw new InboxNotFound('bad folder');
    const limit = Math.min(Math.max(1, o.limit ?? LIMITS.pageDefault), LIMITS.pageMax);
    const offset = o.cursor && /^s\d{1,7}$/.test(o.cursor) ? Number(o.cursor.slice(1)) : null;
    const before = o.cursor && /^\d{1,12}$/.test(o.cursor) ? Number(o.cursor) : null;
    if (o.cursor && before === null && offset === null) throw new InboxNotFound('bad cursor');
    const sort = o.sort ?? 'date', dir = o.dir ?? 'desc';
    const crit = imapCriteria(o);
    const plainOrder = sort === 'date' && dir === 'desc';
    return this.with(async (c) => {
      const box = await c.examine(folder).catch(() => { throw new InboxNotFound('no such folder'); });
      const page = async (uids: number[]) => (await this.summaries(c, folder, box.uidValidity, uids));
      if (crit.length || !plainOrder) {
        const sorted = await c.sort(`${dir === 'desc' ? 'REVERSE ' : ''}${SORT_KEY[sort]}`, crit);
        if (sorted) {
          const at = offset ?? 0;
          const uids = sorted.slice(at, at + limit);
          const got = new Map((await page(uids)).map((m) => [m.id, m]));
          return { items: uids.map((u) => got.get(imapMessageId(folder, box.uidValidity, u))).filter((m): m is InboxMessageSummary => !!m), nextCursor: at + limit < sorted.length ? `s${at + limit}` : null, sortedBy: 'server', scope: 'folder' };
        }
      }
      if (crit.length) {
        const newestFirst = (await c.search(crit)).reverse().filter((u) => before === null || u < before);
        const uids = newestFirst.slice(0, limit);
        const items = (await page(uids)).sort((a, b) => Number(b.id.split('.')[2]) - Number(a.id.split('.')[2]));
        return { items: plainOrder ? items : sortPage(items, sort, dir), nextCursor: newestFirst.length > limit && uids.length ? String(uids[uids.length - 1]) : null, sortedBy: plainOrder ? 'server' : 'page', scope: 'folder' };
      }
      // A window of UIDs just below the cursor (or the folder's end), widened until a full page and one more is in hand: never "all UIDs of a big folder".
      let hi = before !== null ? before - 1 : box.uidNext !== null ? box.uidNext - 1 : 0x7fffffff;
      let window = limit * 3, lo = 1;
      const got: number[] = [];
      for (;;) {
        lo = Math.max(1, hi - window + 1);
        if (hi >= lo) got.push(...(await c.searchRange(lo, hi)).filter((u) => u >= lo && u <= hi));
        if (got.length > limit || lo <= 1) break;
        hi = lo - 1; window *= 2;
      }
      const newestFirst = [...new Set(got)].sort((a, b) => b - a);
      const uids = newestFirst.slice(0, limit);
      const items = (await page(uids)).sort((a, b) => Number(b.id.split('.')[2]) - Number(a.id.split('.')[2]));
      return { items: plainOrder ? items : sortPage(items, sort, dir), nextCursor: newestFirst.length > limit && uids.length ? String(uids[uids.length - 1]) : null, sortedBy: plainOrder ? 'server' : 'page', scope: 'folder' };
    });
  }

  /** The whole mail, by BODY.PEEK[], after a size check from the server's own RFC822.SIZE. */
  private async full(c: ImapClient, id: string): Promise<{ summary: InboxMessageSummary; bytes: Uint8Array; folder: string; validity: string }> {
    const { folder, validity, uid } = parseMessageId(id);
    const box = await c.examine(folder).catch(() => { throw new InboxNotFound('no such folder'); });
    if (box.uidValidity !== validity) throw new InboxNotFound('the folder was renumbered');
    const meta = (await c.fetchForList([uid], 0))[0];
    if (!meta) throw new InboxNotFound('no such message');
    if ((meta.size ?? 0) > LIMITS.messageBytes) throw new InboxTooLarge('mail too large');
    const body = (await c.fetch([uid], true))[0]?.body;
    if (!body) throw new InboxNotFound('no such message');
    const summary = (await this.summaries(c, folder, validity, [uid]))[0];
    if (!summary) throw new InboxNotFound('no such message');
    return { summary, bytes: new Uint8Array(body), folder, validity };
  }

  async message(id: string, o: GetOptions = {}): Promise<InboxMessage> {
    return this.with(async (c) => {
      const { summary, bytes } = await this.full(c, id);
      const p = await parseForInbox(bytes);
      return composeMessage({ ...summary, subject: summary.subject || p.subject, from: summary.from ?? p.from }, p, o);
    });
  }

  async conversation(threadId: string, o: GetOptions = {}): Promise<InboxConversation> {
    const root = unb64(threadId);
    if (!/^<[^<>\s]{1,300}>$/.test(root)) throw new InboxNotFound('bad thread');
    return this.with(async (c) => {
      const names = ['INBOX'];
      const sent = findSentFolder(await c.list());
      if (sent && sent.toUpperCase() !== 'INBOX') names.push(sent);
      const found: Array<{ id: string; at: number; summary: InboxMessageSummary; bytes: Uint8Array }> = [];
      for (const folder of names) {
        const box = await c.examine(folder).catch(() => null);
        if (!box) continue;
        const uids = (await c.searchThread(root)).slice(-LIMITS.conversationMessages);
        for (const uid of uids) {
          const id = imapMessageId(folder, box.uidValidity, uid);
          const { summary, bytes } = await this.full(c, id).catch((e) => { if (e instanceof InboxNotFound) return { summary: null, bytes: null }; throw e; }) as { summary: InboxMessageSummary | null; bytes: Uint8Array | null };
          if (summary && bytes) found.push({ id, at: summary.receivedAt ? Date.parse(summary.receivedAt) : 0, summary, bytes });
        }
      }
      if (!found.length) throw new InboxNotFound('no such conversation');
      found.sort((a, b) => a.at - b.at);
      const seen = new Set<string>();
      const messages: InboxMessage[] = [];
      for (const f of found) {
        const p = await parseForInbox(f.bytes);
        if (p.messageId && seen.has(p.messageId)) continue;
        if (p.messageId) seen.add(p.messageId);
        if (messages.length >= LIMITS.conversationMessages) break;
        messages.push(composeMessage(f.summary, p, o));
      }
      return { id: threadId, messages, truncated: found.length > messages.length };
    });
  }

  async findByMessageId(header: string): Promise<string | null> {
    const h = header.trim();
    if (!/^<[^<>\s]{1,300}>$/.test(h)) return null;
    return this.with(async (c) => {
      const names = ['INBOX'];
      const sent = findSentFolder(await c.list());
      if (sent && sent.toUpperCase() !== 'INBOX') names.push(sent);
      for (const folder of names) {
        const box = await c.examine(folder).catch(() => null);
        if (!box) continue;
        const uids = await c.searchThread(h);
        for (const uid of uids.slice().reverse()) {
          const id = imapMessageId(folder, box.uidValidity, uid);
          const m = (await this.summaries(c, folder, box.uidValidity, [uid]))[0];
          if (m) return id;
        }
      }
      return null;
    });
  }

  /**
   * IMAP's cheapest read: one STATUS (UIDNEXT UIDVALIDITY UNSEEN), which opens nothing and touches no flag. Only when UIDNEXT moved is the folder EXAMINEd (read-only) and UID SEARCHed for the new UIDs.
   * The token is {v: UIDVALIDITY, n: UIDNEXT}; a changed UIDVALIDITY starts again. No STORE, no SELECT, no BODY[] without PEEK (the client's command door refuses them).
   */
  async changes(folderId: string, token: string | null): Promise<InboxChanges> {
    const folder = unb64(folderId);
    if (!folder || folder.length > 300) throw new InboxNotFound('bad folder');
    const t = openToken<{ v: string; n: number }>(token);
    return this.with(async (c) => {
      const st = await c.changeStatus(folder).catch(() => { throw new InboxNotFound('no such folder'); });
      const next = sealToken({ v: st.uidValidity, n: st.uidNext });
      if (!t || t.v !== st.uidValidity || !Number.isInteger(t.n) || st.uidNext <= t.n) return { token: next, newCount: 0, newest: [], unread: st.unread };
      await c.examine(folder).catch(() => { throw new InboxNotFound('no such folder'); });
      const uids = (await c.searchRange(t.n, st.uidNext - 1)).filter((u) => u >= t.n).sort((a, b) => b - a);
      return { token: next, newCount: uids.length, newest: uids.slice(0, CHANGES_NEWEST).map((u) => imapMessageId(folder, st.uidValidity, u)), unread: st.unread };
    });
  }

  async attachment(messageId: string, attachmentId: string): Promise<InboxAttachmentBytes> {
    return this.with(async (c) => {
      const { bytes } = await this.full(c, messageId);
      const a = pickAttachment(await parseForInbox(bytes), attachmentId);
      if (!a) throw new InboxNotFound('no such attachment');
      return a;
    });
  }
}
