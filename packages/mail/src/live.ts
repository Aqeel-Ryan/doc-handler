import { ReconnectNeeded } from './google.ts';
import { withoutViewer, withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import type { ProviderConfigs } from './connector.ts';
import { outlookFor } from './outlook-sync.ts';
import { parseEml } from './parse.ts';
import { gmailFor, loadMailbox } from './sync.ts';
import { clearLiveCache, liveCache, liveListTtlMs, liveMessageTtlMs } from './live-cache.ts';

/** One row of the mailbox list. Read live from the provider for one request; nothing here is stored. */
export interface LiveMailRow { id: string; from: string | null; fromName: string | null; subject: string; preview: string; receivedAt: string; hasAttachments: boolean; isRead: boolean }
export interface LiveMailBody {
  id: string; from: string | null; to: string[]; cc: string[]; replyTo: string | null; date: string | null; subject: string; bodyText: string;
  /** The HTML part with inline images put in as data: URIs. Remote images are NOT loaded (the viewer blocks them). */
  bodyHtml: string | null;
  attachments: Array<{ filename: string; mimeType: string; size: number }>;
}
export type LiveList = { ok: true; rows: LiveMailRow[] } | { ok: false; reason: 'not_connected' | 'not_set_up' | 'reconnect' | 'unsupported' };

/** The attachments a person sees: real files, not the tiny inline pictures of a signature. Index in this list is the attachment's number everywhere. */
const visible = <A extends { inline: boolean; filename: string }>(m: { attachments: A[] }): A[] => m.attachments.filter((a) => !a.inline || a.filename);

const preview = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 160);

/**
 * The newest mail of one connected mailbox, for a person to read in the Inbox. Read-only (a GET to the provider), never stored, no cursor moves.
 * Outlook pages by `skip`; Gmail returns the latest 30 days; IMAP is not offered here yet.
 * The provider's answer is held in this process's memory for a few seconds (live-cache.ts, D-68), so a click that only changes what is open does not list the
 * mailbox again; `fresh` skips it ("Refresh"). The caller has already checked that this person may read this mailbox.
 */
export async function liveList(deps: Deps, cfgs: ProviderConfigs, tenantId: string, mailboxId: string, o: { limit: number; skip: number; q?: string }, opts: { fresh?: boolean } = {}): Promise<LiveList> {
  const mb = await withoutViewer(() => withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, mailboxId)));
  if (!mb || mb.status !== 'connected') return { ok: false, reason: 'not_connected' };
  const key = `${tenantId}:${mailboxId}:list:${o.skip}:${o.limit}:${(o.q ?? '').slice(0, 200)}`;
  return liveCache.load<LiveList>(key, liveListTtlMs(), async () => {
    const r = await listFromProvider(deps, cfgs, tenantId, mb, o);
    return { value: r, bytes: r.ok ? JSON.stringify(r.rows).length * 2 : 0, keep: r.ok };
  }, opts);
}

async function listFromProvider(deps: Deps, cfgs: ProviderConfigs, tenantId: string, mb: NonNullable<Awaited<ReturnType<typeof loadMailbox>>>, o: { limit: number; skip: number; q?: string }): Promise<LiveList> {
  try {
    if (mb.provider === 'microsoft') {
      if (!cfgs.microsoft) return { ok: false, reason: 'not_set_up' };
      const rows = await outlookFor(deps.db, cfgs.microsoft, mb).listRecent(o.limit, o.skip, o.q);
      return { ok: true, rows: rows.map((r) => ({ ...r, receivedAt: r.receivedAt.toISOString(), preview: preview(r.preview) })) };
    }
    if (mb.provider === 'google') {
      if (!cfgs.google) return { ok: false, reason: 'not_set_up' };
      const g = gmailFor(deps.db, cfgs.google, mb);
      const ids = (await g.listSince(new Date(Date.now() - 30 * 86_400_000), 200)).reverse().slice(o.skip, o.skip + o.limit);
      const rows: LiveMailRow[] = [];
      for (const { id } of ids) {
        const m = await parseEml((await g.raw(id)).raw);
        rows.push({ id, from: m.from, fromName: null, subject: m.subject, preview: preview(m.bodyText), receivedAt: (m.date ?? new Date()).toISOString(), hasAttachments: m.attachments.some((a) => !a.inline), isRead: true });
      }
      const q = o.q?.toLowerCase();
      return { ok: true, rows: q ? rows.filter((r) => `${r.from} ${r.subject} ${r.preview}`.toLowerCase().includes(q)) : rows };
    }
    return { ok: false, reason: 'unsupported' };
  } catch (e) {
    if (e instanceof ReconnectNeeded) { clearLiveCache(tenantId, mb.id); return { ok: false, reason: 'reconnect' }; }
    throw e;
  }
}

type ParsedMail = Awaited<ReturnType<typeof parseEml>>;

/**
 * The parsed mail, read from the provider once and held in memory for a short while (D-68), so opening a mail and then its files is one download, not one
 * for the page and one for each file. Null when the mailbox cannot be read now or the mail is gone (never kept).
 */
async function parsedMail(deps: Deps, cfgs: ProviderConfigs, tenantId: string, mailboxId: string, id: string, opts: { fresh?: boolean } = {}): Promise<ParsedMail | null> {
  const mb = await withoutViewer(() => withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, mailboxId)));
  if (!mb || mb.status !== 'connected') return null;
  try {
    return await liveCache.load<ParsedMail | null>(`${tenantId}:${mailboxId}:msg:${id}`, liveMessageTtlMs(), async () => {
      let raw: Uint8Array;
      if (mb.provider === 'microsoft') { if (!cfgs.microsoft) return { value: null, bytes: 0, keep: false }; raw = await outlookFor(deps.db, cfgs.microsoft, mb).raw(id); }
      else if (mb.provider === 'google') { if (!cfgs.google) return { value: null, bytes: 0, keep: false }; raw = (await gmailFor(deps.db, cfgs.google, mb).raw(id)).raw; }
      else return { value: null, bytes: 0, keep: false };
      return { value: await parseEml(raw), bytes: raw.length, keep: true };
    }, opts);
  } catch (e) {
    if (e instanceof ReconnectNeeded) clearLiveCache(tenantId, mailboxId);
    return null;
  }
}

/** One mail of a connected mailbox, parsed, by the provider's id from `liveList`. Null when the mailbox cannot be read or the mail is gone. */
export async function liveMessage(deps: Deps, cfgs: ProviderConfigs, tenantId: string, mailboxId: string, id: string, opts: { fresh?: boolean } = {}): Promise<LiveMailBody | null> {
  const m = await parsedMail(deps, cfgs, tenantId, mailboxId, id, opts);
  if (!m) return null;
  let html = m.bodyHtml ?? null;
  if (html) {
    // cid: images are inline attachments of this mail: put them in the page itself, up to 2 MB in all.
    let budget = 2_000_000;
    for (const a of m.attachments) {
      if (!a.contentId || !a.mimeType.startsWith('image/') || a.mimeType.includes('svg') || a.bytes.length > budget) continue;
      budget -= a.bytes.length;
      html = html.split(`cid:${a.contentId.replace(/^<|>$/g, '')}`).join(`data:${a.mimeType};base64,${Buffer.from(a.bytes).toString('base64')}`);
    }
  }
  return {
    id, from: m.from, to: m.to, cc: m.cc, replyTo: m.replyTo ?? null, date: m.date ? m.date.toISOString() : null, subject: m.subject, bodyText: m.bodyText, bodyHtml: html,
    attachments: visible(m).map((a) => ({ filename: a.filename, mimeType: a.mimeType, size: a.bytes.length })),
  };
}

/** The bytes of one attachment (by its number in the mail's list). Read live, held in memory only as part of the parsed mail above. Null when the mail or the file is gone. */
export async function liveAttachment(deps: Deps, cfgs: ProviderConfigs, tenantId: string, mailboxId: string, id: string, index: number): Promise<{ filename: string; mimeType: string; bytes: Uint8Array } | null> {
  const m = await parsedMail(deps, cfgs, tenantId, mailboxId, id);
  const a = m ? visible(m)[index] : undefined;
  return a ? { filename: a.filename || 'attachment', mimeType: a.mimeType, bytes: a.bytes } : null;
}
