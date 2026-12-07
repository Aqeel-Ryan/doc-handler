import { addressParser, decodeWords } from 'postal-mime';
import { MailNotFound, type Gmail } from '../google.ts';
import { parseRawHeaders } from '../sync/item.ts';
import { composeMessage, parseForInbox, pickAttachment, previewOf } from './mime.ts';
import {
  BULK_HEADER_NAMES, bulkHeadersOf, CHANGES_NEWEST, InboxNotFound, sortPage, InboxTooLarge, LIMITS, openToken, sealToken, type InboxChanges,
  type FolderKind, type GetOptions, type InboxAddress, type InboxAttachmentBytes, type InboxConversation, type InboxFolder, type InboxMessage, type InboxMessageSummary, type InboxPage, type ListOptions, type MailReadPort,
} from './types.ts';

/**
 * The inbox read port for Gmail. Every request is a GET (the Gmail client's read door): messages.list, messages.get (format metadata or raw), threads.get, labels.list and labels.get.
 * messages.get does NOT remove the UNREAD label: only users.messages.modify does, and no read path calls it. Nothing is stored or kept.
 * Folders are labels (Gmail has no folders); the folder id is the label id. A paging cursor is Gmail's own pageToken. Thread ids are Gmail's own threadId.
 * Cost (Gmail quota units, per user per minute 6,000): a list page of 25 is one messages.list (5) plus 25 messages.get with format=metadata (25 x 20), about 505 units.
 */
const SYSTEM: Array<[string, string, FolderKind]> = [['INBOX', 'Inbox', 'inbox'], ['STARRED', 'Starred', 'starred'], ['SENT', 'Sent', 'sent'], ['DRAFT', 'Drafts', 'drafts'], ['SPAM', 'Spam', 'junk'], ['TRASH', 'Trash', 'trash']];
const SAFE_ID = /^[A-Za-z0-9_-]{1,200}$/;
const META = ['From', 'Subject', 'Date', ...BULK_HEADER_NAMES].map((h) => `metadataHeaders=${h}`).join('&');

function parseFrom(v: string | undefined): InboxAddress | null {
  if (!v) return null;
  const a = addressParser(decodeWords(v), { flatten: true })[0];
  const address = (a?.address ?? '').trim().toLowerCase();
  return address ? { name: a?.name?.trim() || null, address } : null;
}

const header = (m: any, name: string): string | undefined => (m.payload?.headers ?? []).find((h: { name: string }) => h.name.toLowerCase() === name.toLowerCase())?.value;

function summaryOf(m: any, folderId: string | null): InboxMessageSummary {
  const labels: string[] = m.labelIds ?? [];
  const bulk = bulkHeadersOf((n) => (m.payload?.headers ?? []).filter((h: { name: string }) => h.name.toLowerCase() === n).map((h: { value: string }) => String(h.value ?? '')));
  return {
    id: String(m.id), threadId: m.threadId ? String(m.threadId) : null, folderId,
    subject: decodeWords(header(m, 'Subject') ?? ''), from: parseFrom(header(m, 'From')), preview: previewOf(String(m.snippet ?? '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')),
    receivedAt: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null,
    hasAttachments: String(m.payload?.mimeType ?? '').toLowerCase().startsWith('multipart/mixed'),
    read: !labels.includes('UNREAD'), flagged: labels.includes('STARRED'),
    ...(Number.isFinite(Number(m.sizeEstimate)) && m.sizeEstimate !== undefined ? { size: Number(m.sizeEstimate) } : {}),
    ...(bulk ? { bulk } : {}),
  };
}

/** A search value for Gmail's q: words only (quotes, parentheses and the operators' own signs are taken out), in parentheses so several words stay one value. */
const gv = (v: string) => `(${v.replace(/[()"{}:\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LIMITS.searchChars)})`;
const gday = (s: string, plus = 0) => { const d = new Date(Date.parse(`${s}T00:00:00Z`) + plus * 86_400_000); return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`; };

/** Gmail's own search words for the list's filter and search fields (https://support.google.com/mail/answer/7190). `before:` is exclusive, so the day after the one named. */
export function gmailQuery(o: ListOptions): string {
  const q: string[] = [];
  const term = (o.q ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, LIMITS.searchChars);
  if (term) q.push(term);
  if (o.filter === 'unread') q.push('is:unread');
  if (o.filter === 'flagged') q.push('is:starred');
  if (o.filter === 'to_me') q.push('to:me');
  if (o.filter === 'has_files' || o.search?.hasFiles) q.push('has:attachment');
  if (o.search?.from?.trim()) q.push(`from:${gv(o.search.from)}`);
  if (o.search?.to?.trim()) q.push(`to:${gv(o.search.to)}`);
  if (o.search?.subject?.trim()) q.push(`subject:${gv(o.search.subject)}`);
  if (o.search?.after) q.push(`after:${gday(o.search.after)}`);
  if (o.search?.before) q.push(`before:${gday(o.search.before, 1)}`);
  return q.join(' ');
}

export class GmailPort implements MailReadPort {
  readonly provider = 'google' as const;
  constructor(private readonly g: Gmail) {}

  private id(x: string): string {
    if (!SAFE_ID.test(x)) throw new InboxNotFound('bad id');
    return encodeURIComponent(x);
  }

  private async guarded<T>(f: () => Promise<T>): Promise<T> {
    try { return await f(); } catch (e) {
      if (e instanceof MailNotFound) throw new InboxNotFound('not found');
      throw e;
    }
  }

  async folders(): Promise<InboxFolder[]> {
    const all: any = await this.g.readJson('/gmail/v1/users/me/labels');
    const have = new Map<string, any>((all.labels ?? []).map((l: any) => [String(l.id), l]));
    const wanted: Array<{ id: string; name: string; kind: FolderKind }> = [];
    for (const [id, name, kind] of SYSTEM) if (have.has(id)) wanted.push({ id, name, kind });
    const users = (all.labels ?? []).filter((x: any) => x.type === 'user').slice(0, 30);
    // nested labels are named "Parent/Child": the parent is the label whose whole name is the part before the last "/"
    const byName = new Map<string, string>(users.map((l: any) => [String(l.name), String(l.id)]));
    const parentOf = new Map<string, string | null>();
    for (const l of users) { const n = String(l.name); const at = n.lastIndexOf('/'); parentOf.set(String(l.id), at > 0 ? byName.get(n.slice(0, at)) ?? null : null); }
    for (const l of users) wanted.push({ id: String(l.id), name: String(l.name).split('/').join(' / '), kind: 'other' });
    const out: InboxFolder[] = [];
    for (const w of wanted) {
      const c: any = await this.g.readJson(`/gmail/v1/users/me/labels/${this.id(w.id)}`).catch(() => ({}));
      out.push({ ...w, unread: Number(c.messagesUnread ?? 0), total: Number(c.messagesTotal ?? 0), parentId: parentOf.get(w.id) ?? null, custom: w.kind === 'other' });
    }
    return out;
  }

  /**
   * The list, newest first (Gmail's own order). Filters and search fields go to Gmail as its own search words; `scope: 'all'` leaves the label out (all mail but Spam and Trash).
   * Gmail cannot order a list any other way: another order is applied to the loaded page only (`sortedBy: 'page'`).
   */
  async list(folderId: string, o: ListOptions = {}): Promise<InboxPage> {
    const limit = Math.min(Math.max(1, o.limit ?? LIMITS.pageDefault), LIMITS.pageMax);
    const all = o.scope === 'all';
    const q = new URLSearchParams({ ...(all ? {} : { labelIds: folderId }), maxResults: String(limit) });
    if (!SAFE_ID.test(folderId)) throw new InboxNotFound('bad folder');
    if (!all && (folderId === 'SPAM' || folderId === 'TRASH')) q.set('includeSpamTrash', 'true');
    const term = gmailQuery(o);
    if (term) q.set('q', term);
    if (o.cursor) { if (!/^[A-Za-z0-9_\-=+/]{1,500}$/.test(o.cursor)) throw new InboxNotFound('bad cursor'); q.set('pageToken', o.cursor); }
    const page: any = await this.guarded(() => this.g.readJson(`/gmail/v1/users/me/messages?${q}`));
    const refs: Array<{ id: string }> = page.messages ?? [];
    const items: InboxMessageSummary[] = [];
    for (let i = 0; i < refs.length; i += 5) {
      const got = await Promise.all(refs.slice(i, i + 5).map((r) => this.g.readJson(`/gmail/v1/users/me/messages/${this.id(r.id)}?format=metadata&${META}`).catch((e) => { if (e instanceof MailNotFound) return null; throw e; })));
      for (const m of got) if (m) items.push(summaryOf(m, all ? null : folderId));
    }
    const sort = o.sort ?? 'date', dir = o.dir ?? 'desc';
    const server = sort === 'date' && dir === 'desc';
    return { items: server ? items : sortPage(items, sort, dir), nextCursor: page.nextPageToken ? String(page.nextPageToken) : null, sortedBy: server ? 'server' : 'page', scope: all ? 'all' : 'folder' };
  }

  private async raw(id: string): Promise<{ meta: any; bytes: Uint8Array }> {
    const m: any = await this.guarded(() => this.g.readJson(`/gmail/v1/users/me/messages/${this.id(id)}?format=raw`));
    if (typeof m.raw !== 'string') throw new InboxNotFound('no body');
    if (Number(m.sizeEstimate ?? 0) > LIMITS.messageBytes) throw new InboxTooLarge('mail too large');
    return { meta: m, bytes: new Uint8Array(Buffer.from(m.raw, 'base64url')) };
  }

  private async build(id: string, o: GetOptions): Promise<InboxMessage> {
    const { meta, bytes } = await this.raw(id);
    const p = await parseForInbox(bytes);
    const hdr = parseRawHeaders(bytes), rawBulk = bulkHeadersOf((n) => hdr[n]);
    const base: InboxMessageSummary = {
      id: String(meta.id), threadId: meta.threadId ? String(meta.threadId) : null, folderId: null, subject: p.subject, from: p.from, preview: previewOf(p.text),
      receivedAt: meta.internalDate ? new Date(Number(meta.internalDate)).toISOString() : p.date?.toISOString() ?? null,
      hasAttachments: p.attachments.some((a) => !a.inline), read: !(meta.labelIds ?? []).includes('UNREAD'), flagged: (meta.labelIds ?? []).includes('STARRED'),
      ...(rawBulk ? { bulk: rawBulk } : {}),
    };
    return composeMessage(base, p, o);
  }

  message(id: string, o: GetOptions = {}): Promise<InboxMessage> { return this.build(id, o); }

  async conversation(threadId: string, o: GetOptions = {}): Promise<InboxConversation> {
    const t: any = await this.guarded(() => this.g.readJson(`/gmail/v1/users/me/threads/${this.id(threadId)}?format=minimal`));
    const refs = ((t.messages ?? []) as Array<{ id: string; internalDate?: string; labelIds?: string[] }>)
      .filter((m) => !(m.labelIds ?? []).includes('DRAFT'))
      .sort((a, b) => Number(a.internalDate ?? 0) - Number(b.internalDate ?? 0));
    if (!refs.length) throw new InboxNotFound('no such thread');
    const messages: InboxMessage[] = [];
    for (const r of refs.slice(0, LIMITS.conversationMessages)) messages.push(await this.build(r.id, o));
    return { id: threadId, messages, truncated: refs.length > LIMITS.conversationMessages };
  }

  async findByMessageId(header: string): Promise<string | null> {
    const h = header.trim().replace(/^<|>$/g, '');
    if (!/^[^<>\s'"]{1,300}$/.test(h)) return null;
    const q = new URLSearchParams({ q: `rfc822msgid:${h}`, maxResults: '1', includeSpamTrash: 'false' });
    const r: any = await this.guarded(() => this.g.readJson(`/gmail/v1/users/me/messages?${q}`)).catch((e) => { if (e instanceof InboxNotFound) return {}; throw e; });
    return r.messages?.[0]?.id ? String(r.messages[0].id) : null;
  }

  /**
   * Gmail's cheapest reads: the label resource (its own messagesUnread) and users.history.list from the token's history id (messageAdded only; 2 quota units), or users.getProfile for the first
   * history id. All GET; nothing is marked read. A history id that Gmail no longer holds starts again (the answer says 0 new, with a fresh token).
   */
  async changes(folderId: string, token: string | null): Promise<InboxChanges> {
    if (!SAFE_ID.test(folderId)) throw new InboxNotFound('bad folder');
    const label: any = await this.guarded(() => this.g.readJson(`/gmail/v1/users/me/labels/${this.id(folderId)}`));
    const unread = Number(label.messagesUnread ?? 0);
    const t = openToken<{ h: string }>(token);
    if (!t || !/^\d{1,20}$/.test(t.h ?? '')) {
      const p = await this.g.profile();
      return { token: sealToken({ h: p.historyId }), newCount: 0, newest: [], unread };
    }
    let page: any;
    try { page = await this.g.readJson(`/gmail/v1/users/me/history?${new URLSearchParams({ startHistoryId: t.h, historyTypes: 'messageAdded', labelId: folderId, maxResults: '100' })}`); } catch (e) {
      if (e instanceof MailNotFound) { const p = await this.g.profile(); return { token: sealToken({ h: p.historyId }), newCount: 0, newest: [], unread }; }
      throw e;
    }
    const added: string[] = [];
    for (const h of page.history ?? []) for (const a of h.messagesAdded ?? []) if ((a.message?.labelIds ?? [folderId]).includes(folderId) && a.message?.id && !added.includes(String(a.message.id))) added.push(String(a.message.id));
    return { token: sealToken({ h: String(page.historyId ?? t.h) }), newCount: added.length, newest: added.reverse().slice(0, CHANGES_NEWEST), unread };
  }

  async attachment(messageId: string, attachmentId: string): Promise<InboxAttachmentBytes> {
    const { bytes } = await this.raw(messageId);
    const a = pickAttachment(await parseForInbox(bytes), attachmentId);
    if (!a) throw new InboxNotFound('no such attachment');
    return a;
  }
}
