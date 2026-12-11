import { ReconnectNeeded } from '../google.ts';
import { GraphHttpError, type Outlook } from '../microsoft.ts';
import { previewOf } from './mime.ts';
import { sanitizeInboxHtml } from './sanitize.ts';
import { htmlToText } from '../html.ts';
import {
  CHANGES_NEWEST, filterPage, InboxNotFound, InboxTooLarge, LIMITS, openToken, sealToken, sortPage, type InboxChanges,
  type FolderKind, type GetOptions, type InboxAddress, type InboxAttachmentBytes, type InboxConversation, type InboxFolder, type InboxMessage, type InboxMessageSummary, type InboxPage, type ListOptions, type MailReadPort,
} from './types.ts';

/**
 * The inbox read port for Microsoft 365, over Graph. Every request is a GET (the Outlook client's read door). Graph does NOT mark a message read when it is fetched with
 * GET /me/messages/{id} (only a client that opens it, or a PATCH of isRead, does), and listing never does. Nothing is stored or kept: a request reads, answers, forgets.
 * Message and folder ids are Graph's own, passed through unchanged; a paging cursor is Graph's own @odata.nextLink, sealed as base64url and accepted back only if it points at this mailbox's folders on the same host.
 */
const WELL_KNOWN: Array<[string, FolderKind]> = [['inbox', 'inbox'], ['sentitems', 'sent'], ['drafts', 'drafts'], ['deleteditems', 'trash'], ['junkemail', 'junk'], ['archive', 'archive']];
const LIST_SELECT = 'id,conversationId,subject,from,receivedDateTime,bodyPreview,hasAttachments,isRead,flag,parentFolderId,isDraft,webLink';
const FULL_SELECT = `${LIST_SELECT},toRecipients,ccRecipients,internetMessageId,body`;
const ATT_EXPAND = 'attachments($select=id,name,contentType,size,isInline,microsoft.graph.fileAttachment/contentId)';
const SAFE_ID = /^[A-Za-z0-9_=+\-.]{1,400}$/;

/** Outlook on the web and Office hosts only, https only (Graph's `webLink`, https://learn.microsoft.com/en-us/graph/api/resources/message). Anything else is dropped, never shown. */
const OUTLOOK_HOST = /^(?:[a-z0-9-]+\.)*(?:outlook\.office\.com|outlook\.office365\.com|outlook\.live\.com|outlook\.office365\.us|outlook\.office\.us|outlook\.cloud\.microsoft|outlook\.com|office\.com|office365\.com)$/i;
export function safeWebLink(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 2000) return null;
  try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password && OUTLOOK_HOST.test(u.hostname) ? u.toString() : null; } catch { return null; }
}

const addr = (r: any): InboxAddress | null => {
  const a = r?.emailAddress?.address ? String(r.emailAddress.address).trim().toLowerCase() : '';
  return a ? { name: r.emailAddress.name && r.emailAddress.name !== a ? String(r.emailAddress.name) : null, address: a } : null;
};
const addrs = (l: unknown): InboxAddress[] => (Array.isArray(l) ? l.map(addr).filter((x): x is InboxAddress => !!x) : []);

function summary(m: any): InboxMessageSummary {
  const size = sizeOf(m);
  return {
    ...(size !== undefined ? { size } : {}),
    id: String(m.id), threadId: m.conversationId ? String(m.conversationId) : null, folderId: m.parentFolderId ? String(m.parentFolderId) : null,
    subject: String(m.subject ?? ''), from: addr(m.from), preview: previewOf(String(m.bodyPreview ?? '')),
    receivedAt: m.receivedDateTime ? new Date(String(m.receivedDateTime)).toISOString() : null,
    hasAttachments: !!m.hasAttachments, read: !!m.isRead, flagged: m.flag?.flagStatus === 'flagged', webLink: safeWebLink(m.webLink),
  };
}

/** Graph's message size (PidTagMessageSize, 0x0E08), asked for only when the list is ordered by size: Graph has no size property to order by. */
const SIZE_PROP = "singleValueExtendedProperties($filter=id eq 'Integer 0x0E08')";
const sizeOf = (m: any): number | undefined => { const v = (m.singleValueExtendedProperties ?? []).find((p: any) => /0x0E08/i.test(String(p.id)))?.value; return v !== undefined && Number.isFinite(Number(v)) ? Number(v) : undefined; };
/** A word for Graph's search language (KQL): quotes and backslashes taken out (the whole $search value is one quoted string). */
const kql = (v: string) => v.replace(/["\\\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LIMITS.searchChars);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().replace('.000Z', 'Z');

/**
 * How one list call is asked of Graph (https://learn.microsoft.com/en-us/graph/query-parameters):
 *   - plain, or with filters and dates only: $filter (isRead, flag/flagStatus, hasAttachments, receivedDateTime) and $orderby. Graph wants a property it orders by to come first in $filter, so
 *     ordering by date puts a receivedDateTime clause first; ordering by subject or sender WITH a filter is not asked of Graph (the page is ordered here).
 *   - with words (the search box, from, to, subject, "to me"): $search in Graph's search language, which cannot be ordered or filtered on isRead or flag: those are applied to the page here.
 */
export function graphListQuery(o: ListOptions, limit: number): { params: URLSearchParams; sortedBy: 'server' | 'page'; pageFilter: ListOptions['filter'] } {
  const p = new URLSearchParams({ $select: LIST_SELECT, $top: String(limit) });
  const sort = o.sort ?? 'date', dir = o.dir ?? 'desc';
  if (sort === 'size') p.set('$expand', SIZE_PROP);
  const s = o.search ?? {};
  const words: string[] = [];
  const term = kql(o.q ?? '');
  if (term) words.push(term);
  if (s.from?.trim()) words.push(`from:${kql(s.from)}`);
  if (s.to?.trim()) words.push(`to:${kql(s.to)}`);
  if (s.subject?.trim()) words.push(`subject:${kql(s.subject)}`);
  if (o.filter === 'to_me' && o.me) words.push(`to:${kql(o.me)}`);
  const files = o.filter === 'has_files' || !!s.hasFiles;
  if (words.length) {
    if (files) words.push('hasAttachments:true');
    if (s.after && DAY.test(s.after)) words.push(`received>=${s.after}`);
    if (s.before && DAY.test(s.before)) words.push(`received<=${s.before}`);
    p.set('$search', `"${words.join(' ')}"`);
    return { params: p, sortedBy: 'page', pageFilter: o.filter === 'unread' || o.filter === 'flagged' ? o.filter : undefined };
  }
  const dates: string[] = [], rest: string[] = [];
  if (s.after && DAY.test(s.after)) dates.push(`receivedDateTime ge ${s.after}T00:00:00Z`);
  if (s.before && DAY.test(s.before)) dates.push(`receivedDateTime lt ${nextDay(s.before)}`);
  if (o.filter === 'unread') rest.push('isRead eq false');
  if (o.filter === 'flagged') rest.push("flag/flagStatus eq 'flagged'");
  if (files) rest.push('hasAttachments eq true');
  const filtered = dates.length + rest.length > 0;
  let sortedBy: 'server' | 'page' = 'server';
  if (sort === 'date') {
    if (filtered && !dates.length) dates.push('receivedDateTime ge 1900-01-01T00:00:00Z');
    p.set('$orderby', `receivedDateTime ${dir}`);
  } else if (sort === 'size' || filtered) {
    sortedBy = 'page';
    if (filtered && !dates.length) dates.push('receivedDateTime ge 1900-01-01T00:00:00Z');
    p.set('$orderby', 'receivedDateTime desc');
  } else {
    p.set('$orderby', `${sort === 'subject' ? 'subject' : 'from/emailAddress/name'} ${dir}`);
  }
  if (filtered) p.set('$filter', [...dates, ...rest].join(' and '));
  return { params: p, sortedBy, pageFilter: undefined };
}

const seal = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const unseal = (s: string) => Buffer.from(s, 'base64url').toString('utf8');

export class GraphPort implements MailReadPort {
  readonly provider = 'microsoft' as const;
  constructor(private readonly o: Outlook, private readonly apiBase: string) {}

  private id(x: string): string {
    if (!SAFE_ID.test(x)) throw new InboxNotFound('bad id');
    return encodeURIComponent(x);
  }

  private async guarded<T>(f: () => Promise<T>): Promise<T> {
    try { return await f(); } catch (e) {
      if (e instanceof GraphHttpError && (e.status === 404 || e.status === 400)) throw new InboxNotFound('not found');
      throw e;
    }
  }

  async folders(): Promise<InboxFolder[]> {
    const kinds = new Map<string, FolderKind>();
    for (const [name, kind] of WELL_KNOWN) {
      const f = await this.o.readJson(`/v1.0/me/mailFolders/${name}?$select=id`).catch((e) => { if (e instanceof ReconnectNeeded) throw e; return null; });
      if (f?.id) kinds.set(String(f.id), kind);
    }
    const sel = '$select=id,displayName,unreadItemCount,totalItemCount,childFolderCount&$top=100';
    const top: any = await this.o.readJson(`/v1.0/me/mailFolders?${sel}`);
    const out: InboxFolder[] = [];
    const one = (f: any, name: string, parentId: string | null) => { const kind = kinds.get(String(f.id)) ?? 'other'; out.push({ id: String(f.id), name, kind, unread: Number(f.unreadItemCount ?? 0), total: Number(f.totalItemCount ?? 0), parentId, custom: kind === 'other' }); };
    let children = 0;
    for (const f of top.value ?? []) {
      one(f, String(f.displayName ?? ''), null);
      if (Number(f.childFolderCount ?? 0) > 0 && children < 20) {
        children++;
        const c: any = await this.o.readJson(`/v1.0/me/mailFolders/${this.id(String(f.id))}/childFolders?${sel}`).catch(() => ({ value: [] }));
        for (const k of c.value ?? []) one(k, `${f.displayName} / ${k.displayName}`, String(f.id));
      }
    }
    return out;
  }

  /**
   * The list of a folder (or, with `scope: 'all'`, of the whole mailbox), with the person's filters, search fields and order (see graphListQuery). A paging cursor is Graph's own
   * @odata.nextLink, sealed, and accepted back only if it points at this mailbox's messages on the same host; the client sends the same options with it.
   */
  async list(folderId: string, o: ListOptions = {}): Promise<InboxPage> {
    const limit = Math.min(Math.max(1, o.limit ?? LIMITS.pageDefault), LIMITS.pageMax);
    const all = o.scope === 'all';
    const plan = graphListQuery(o, limit);
    let url: string;
    if (o.cursor) {
      url = unseal(o.cursor);
      // Graph can change a folder segment to OData key syntax in its continuation URL.
      const next = URL.parse(url);
      const folderPath = all ? null : this.id(folderId);
      const path = next?.pathname.replace(/%27/gi, "'").replace(/%3d/gi, '=');
      const validPath = all ? path === '/v1.0/me/messages' : [
        `/v1.0/me/mailFolders/${folderPath}/messages`,
        `/v1.0/me/mailFolders('${folderPath}')/messages`,
      ].some((candidate) => path === candidate.replace(/%3d/gi, '='));
      if (!next || next.origin !== new URL(this.apiBase).origin || next.username || next.password || next.hash || !validPath) throw new InboxNotFound('bad cursor');
    } else {
      url = all ? `/v1.0/me/messages?${plan.params}` : `/v1.0/me/mailFolders/${this.id(folderId)}/messages?${plan.params}`;
    }
    const page: any = await this.guarded(() => this.o.readJson(url));
    let items: InboxMessageSummary[] = filterPage((page.value ?? []).map(summary), plan.pageFilter);
    const sort = o.sort ?? 'date', dir = o.dir ?? 'desc';
    // a $search answer is by relevance: each page is shown in the order asked (newest first unless another order was chosen)
    if (plan.sortedBy === 'page') items = sortPage(items, sort, dir);
    const next = page['@odata.nextLink'];
    return { items, nextCursor: next ? seal(String(next)) : null, sortedBy: plan.sortedBy, scope: all ? 'all' : 'folder' };
  }

  private async attachmentsOf(m: any, shown: { cid: Map<string, string> }, messageId: string) {
    const list = (Array.isArray(m.attachments) ? m.attachments : []).filter((a: any) => a && a.id);
    let total = 0, fetched = 0;
    for (const a of list) {
      const type = String(a.contentType ?? '').toLowerCase();
      const cid = a.contentId ? String(a.contentId).replace(/^<|>$/g, '').trim().toLowerCase() : null;
      if (!a.isInline || !cid || !/^image\/(png|jpe?g|gif|webp)$/.test(type) || Number(a.size) > LIMITS.inlineImageBytes || total + Number(a.size) > LIMITS.inlineTotalBytes || fetched >= 10) continue;
      fetched++;
      const bytes = await this.o.readBytes(`/v1.0/me/messages/${this.id(messageId)}/attachments/${this.id(String(a.id))}/$value`).catch(() => null);
      if (!bytes) continue;
      total += bytes.length;
      shown.cid.set(cid, `data:${type.replace('jpg', 'jpeg')};base64,${Buffer.from(bytes).toString('base64')}`);
    }
    return list;
  }

  private async compose(m: any, o: GetOptions): Promise<InboxMessage> {
    const base = summary(m);
    const body = m.body ?? {};
    const isHtml = String(body.contentType ?? '').toLowerCase() === 'html';
    const content = String(body.content ?? '').slice(0, LIMITS.htmlChars);
    const shown = { cid: new Map<string, string>() };
    const atts = await this.attachmentsOf(m, shown, String(m.id));
    const clean = isHtml ? sanitizeInboxHtml(content, { cid: shown.cid, showImages: !!o.showImages }) : null;
    return {
      ...base,
      to: addrs(m.toRecipients), cc: addrs(m.ccRecipients), messageIdHeader: m.internetMessageId ? String(m.internetMessageId) : null,
      html: clean?.html ?? null, text: isHtml ? htmlToText(content) : content,
      remoteImagesBlocked: clean?.remoteBlocked ?? 0, imagesShown: !!o.showImages,
      attachments: atts.map((a: any) => ({
        id: String(a.id), name: String(a.name ?? 'attachment'), type: String(a.contentType ?? 'application/octet-stream'), size: Number(a.size ?? 0),
        inline: !!a.isInline && (!a.contentId || shown.cid.has(String(a.contentId).replace(/^<|>$/g, '').trim().toLowerCase())),
      })),
    };
  }

  async message(id: string, o: GetOptions = {}): Promise<InboxMessage> {
    const m = await this.guarded(() => this.o.readJson(`/v1.0/me/messages/${this.id(id)}?$select=${FULL_SELECT}&$expand=${ATT_EXPAND}`));
    return this.compose(m, o);
  }

  async conversation(threadId: string, o: GetOptions = {}): Promise<InboxConversation> {
    if (!SAFE_ID.test(threadId)) throw new InboxNotFound('bad id');
    const q = new URLSearchParams({ $filter: `conversationId eq '${threadId.replace(/'/g, "''")}'`, $select: FULL_SELECT, $expand: ATT_EXPAND, $top: String(LIMITS.conversationMessages + 1) });
    const page: any = await this.guarded(() => this.o.readJson(`/v1.0/me/messages?${q}`));
    const rows = (page.value ?? []).filter((m: any) => !m.isDraft).sort((a: any, b: any) => String(a.receivedDateTime).localeCompare(String(b.receivedDateTime)));
    if (!rows.length) throw new InboxNotFound('no such conversation');
    const truncated = rows.length > LIMITS.conversationMessages || !!page['@odata.nextLink'];
    const messages: InboxMessage[] = [];
    for (const m of rows.slice(0, LIMITS.conversationMessages)) messages.push(await this.compose(m, o));
    return { id: threadId, messages, truncated };
  }

  async findByMessageId(header: string): Promise<string | null> {
    const h = header.trim();
    if (!/^<[^<>\s']{1,300}>$/.test(h)) return null;
    const q = new URLSearchParams({ $filter: `internetMessageId eq '${h}'`, $select: 'id', $top: '1' });
    const r: any = await this.guarded(() => this.o.readJson(`/v1.0/me/messages?${q}`)).catch((e) => { if (e instanceof InboxNotFound) return { value: [] }; throw e; });
    return r.value?.[0]?.id ? String(r.value[0].id) : null;
  }

  /**
   * Graph's cheapest two reads: the folder resource (its own unreadItemCount) and the messages of the folder newer than the token's time, id and time only (no body, no preview).
   * The token is {at: the newest arrival time seen, ids: the ids seen at exactly that time}. Both calls are GET; neither marks anything read.
   */
  async changes(folderId: string, token: string | null): Promise<InboxChanges> {
    const folder: any = await this.guarded(() => this.o.readJson(`/v1.0/me/mailFolders/${this.id(folderId)}?$select=id,unreadItemCount`));
    const unread = Number(folder.unreadItemCount ?? 0);
    const t = openToken<{ at: string; ids: string[] }>(token);
    const q = new URLSearchParams({ $select: 'id,receivedDateTime', $top: String(CHANGES_NEWEST + 1), $orderby: 'receivedDateTime desc' });
    if (t?.at && !Number.isNaN(Date.parse(t.at))) q.set('$filter', `receivedDateTime ge ${new Date(t.at).toISOString().replace('.000Z', 'Z')}`);
    const page: any = await this.guarded(() => this.o.readJson(`/v1.0/me/mailFolders/${this.id(folderId)}/messages?${q}`));
    const rows = (page.value ?? []).map((m: any) => ({ id: String(m.id), at: new Date(String(m.receivedDateTime)).toISOString() })) as Array<{ id: string; at: string }>;
    const seen = new Set(t?.ids ?? []);
    const fresh = t ? rows.filter((r) => !(r.at === t.at && seen.has(r.id))) : [];
    const top = rows[0];
    const at = top && (!t || top.at >= t.at) ? top.at : t?.at ?? new Date(0).toISOString();
    const ids = at === t?.at ? [...new Set([...(t?.ids ?? []), ...rows.filter((r) => r.at === at).map((r) => r.id)])] : rows.filter((r) => r.at === at).map((r) => r.id);
    return { token: sealToken({ at, ids }), newCount: fresh.length, newest: fresh.slice(0, CHANGES_NEWEST).map((r) => r.id), unread };
  }

  async attachment(messageId: string, attachmentId: string): Promise<InboxAttachmentBytes> {
    const path = `/v1.0/me/messages/${this.id(messageId)}/attachments/${this.id(attachmentId)}`;
    const meta: any = await this.guarded(() => this.o.readJson(`${path}?$select=name,contentType,size`));
    if (Number(meta.size) > LIMITS.attachmentBytes) throw new InboxTooLarge('attachment too large');
    const bytes = await this.guarded(() => this.o.readBytes(`${path}/$value`));
    if (bytes.length > LIMITS.attachmentBytes) throw new InboxTooLarge('attachment too large');
    return { name: String(meta.name ?? 'attachment'), type: String(meta.contentType ?? 'application/octet-stream'), bytes };
  }
}
