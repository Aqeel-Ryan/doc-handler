import { ReconnectNeeded } from './google.ts';
import { withoutViewer, withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import type { ProviderConfigs } from './connector.ts';
import { outlookFor } from './outlook-sync.ts';
import { parseEml } from './parse.ts';
import { gmailFor, loadMailbox } from './sync.ts';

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
 */
export async function liveList(deps: Deps, cfgs: ProviderConfigs, tenantId: string, mailboxId: string, o: { limit: number; skip: number; q?: string }): Promise<LiveList> {
  const mb = await withoutViewer(() => withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, mailboxId)));
  if (!mb || mb.status !== 'connected') return { ok: false, reason: 'not_connected' };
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
    if (e instanceof ReconnectNeeded) return { ok: false, reason: 'reconnect' };
    throw e;
  }
}

/** One mail of a connected mailbox, parsed, by the provider's id from `liveList`. Null when the mailbox cannot be read or the mail is gone. */
export async function liveMessage(deps: Deps, cfgs: ProviderConfigs, tenantId: string, mailboxId: string, id: string): Promise<LiveMailBody | null> {
  const mb = await withoutViewer(() => withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, mailboxId)));
  if (!mb || mb.status !== 'connected') return null;
  try {
    let raw: Uint8Array;
    if (mb.provider === 'microsoft') { if (!cfgs.microsoft) return null; raw = (await outlookFor(deps.db, cfgs.microsoft, mb).message(id)).raw; }
    else if (mb.provider === 'google') { if (!cfgs.google) return null; raw = (await gmailFor(deps.db, cfgs.google, mb).raw(id)).raw; }
    else return null;
    const m = await parseEml(raw);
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
  } catch (e) {
    if (e instanceof ReconnectNeeded) return null;
    return null;
  }
}

/** The bytes of one attachment (by its number in the mail's list). Read live, never stored. Null when the mail or the file is gone. */
export async function liveAttachment(deps: Deps, cfgs: ProviderConfigs, tenantId: string, mailboxId: string, id: string, index: number): Promise<{ filename: string; mimeType: string; bytes: Uint8Array } | null> {
  const mb = await withoutViewer(() => withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, mailboxId)));
  if (!mb || mb.status !== 'connected') return null;
  try {
    let raw: Uint8Array;
    if (mb.provider === 'microsoft') { if (!cfgs.microsoft) return null; raw = (await outlookFor(deps.db, cfgs.microsoft, mb).message(id)).raw; }
    else if (mb.provider === 'google') { if (!cfgs.google) return null; raw = (await gmailFor(deps.db, cfgs.google, mb).raw(id)).raw; }
    else return null;
    const a = visible(await parseEml(raw))[index];
    return a ? { filename: a.filename || 'attachment', mimeType: a.mimeType, bytes: a.bytes } : null;
  } catch { return null; }
}
