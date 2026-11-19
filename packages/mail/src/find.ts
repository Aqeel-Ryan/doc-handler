import { withoutViewer, withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import type { ProviderConfigs } from './connector.ts';
import { fetchImapByProviderId, recentImap } from './imap-sync.ts';
import { linkUnmatchedOutlook, outlookFor } from './outlook-sync.ts';
import { parseEml, type ParsedMail } from './parse.ts';
import { ReconnectNeeded } from './google.ts';
import { gmailFor, loadMailbox, type MailboxRow } from './sync.ts';

/** A mail fetched live from a connected mailbox for a person to read. It is never stored: it lives for one request. */
export interface FoundMail {
  mail: ParsedMail;
  mailbox: { id: string; address: string; userId: string; provider: string };
  /** The provider's own id for the message now (Outlook's changes when a mail is moved, so this is refreshed on every find). */
  providerId: string | null;
  /** How it was found: by the id we kept, by its Message-ID header, or by searching the mailbox around its date (the slow last resort). */
  via: 'provider_id' | 'message_id' | 'search';
}

/** What was kept about a mail when it was put in front of a person. Every part is optional: the lookup uses what it has. */
export interface MailHint { mailboxId?: string | null; providerId?: string | null; messageId?: string | null }

/** How far either side of the time a mail arrived is searched in Outlook (only the last resort uses it). */
const WINDOW_MS = 6 * 3_600_000;

/**
 * Finds ONE mail again in the connected mailboxes of a company. Read-only: nothing is stored and no cursor moves.
 * In order, per mailbox (the one the mail arrived in first):
 *   1. the provider id kept at the time (one request) – Outlook's changes if the mail was moved, so a miss is not the end;
 *   2. the Message-ID header, asked of the provider directly (Outlook: filter across every folder; Gmail: rfc822msgid) – any age, any folder;
 *   3. a search of the mailbox around the date it arrived (the old behaviour; slow on Gmail and IMAP, and capped).
 * Every candidate is checked with `matches` (the Message-ID hash the Sales flow kept), so a wrong mail is never shown.
 * Null when no connected mailbox has it (deleted, in junk, or its provider is not set up). A mailbox whose sign-in has lapsed raises ReconnectNeeded.
 */
export async function findMail(deps: Deps, cfgs: ProviderConfigs, tenantId: string, receivedAt: Date | null, matches: (m: ParsedMail) => boolean, hint: MailHint & { preferAddress?: string | null } = {}): Promise<FoundMail | null> {
  const ids = await withoutViewer(() => withTenant(deps.db, tenantId, async (tx) => (await tx.query(`SELECT id FROM mailbox WHERE status = 'connected'`)).rows.map((r) => r.id as string)));
  const loaded: MailboxRow[] = [];
  for (const id of ids) { const mb = await withoutViewer(() => withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, id))); if (mb) loaded.push(mb); }
  const rank = (m: MailboxRow) => (hint.mailboxId && m.id === hint.mailboxId ? 2 : 0) + (hint.preferAddress && m.address.toLowerCase() === hint.preferAddress.toLowerCase() ? 1 : 0);
  loaded.sort((a, b) => rank(b) - rank(a));
  const ageDays = receivedAt ? Math.ceil((Date.now() - receivedAt.getTime()) / 86_400_000) + 2 : 30;
  // The id we kept belongs to ONE mailbox; another mailbox's lookup must not use it.
  for (const mb of loaded) {
    const box = { id: mb.id, address: mb.address, userId: mb.user_id, provider: mb.provider ?? 'google' };
    const own = !hint.mailboxId || hint.mailboxId === mb.id;
    const pid = own ? hint.providerId ?? null : null;
    /** A direct lookup may fail for ordinary reasons (moved, removed): that is a miss, not an error. A lapsed sign-in is an error the person must see. */
    const attempt = async (fn: () => Promise<{ mail: ParsedMail; providerId: string | null } | null>, via: FoundMail['via']): Promise<FoundMail | null> => {
      try { const r = await fn(); return r && matches(r.mail) ? { mail: r.mail, mailbox: box, providerId: r.providerId, via } : null; }
      catch (e) { if (e instanceof ReconnectNeeded) throw e; return null; }
    };
    let hit: FoundMail | null = null;
    if (mb.provider === 'microsoft') {
      if (!cfgs.microsoft) continue;
      const o = outlookFor(deps.db, cfgs.microsoft, mb);
      const fetchOne = async (id: string) => ({ mail: await parseEml((await o.message(id)).raw), providerId: id });
      if (pid) hit = await attempt(() => fetchOne(pid), 'provider_id');
      if (!hit && hint.messageId) hit = await attempt(async () => { const ref = await o.findByInternetId(hint.messageId!); return ref ? fetchOne(ref.id) : null; }, 'message_id');
      if (!hit) {
        const from = receivedAt ? new Date(receivedAt.getTime() - WINDOW_MS) : new Date(Date.now() - 30 * 86_400_000);
        for (const ref of await o.listSince(from, 400)) {
          if (receivedAt && Math.abs(ref.receivedAt.getTime() - receivedAt.getTime()) > 2 * WINDOW_MS) continue;
          const mail = await parseEml((await o.message(ref.id)).raw);
          if (matches(mail)) { hit = { mail, mailbox: box, providerId: ref.id, via: 'search' }; break; }
        }
      }
    } else if (mb.provider === 'imap') {
      if (pid) hit = await attempt(async () => { const m = await fetchImapByProviderId(deps, tenantId, mb.id, pid); return m ? { mail: m, providerId: pid } : null; }, 'provider_id');
      if (!hit) {
        let found: ParsedMail | null = null;
        await recentImap(deps, tenantId, mb.id, ageDays, 1500, async (m) => { if (!found && matches(m)) found = m; });
        if (found) hit = { mail: found, mailbox: box, providerId: null, via: 'search' };
      }
    } else if (cfgs.google) {
      const g = gmailFor(deps.db, cfgs.google, mb);
      const fetchOne = async (id: string) => ({ mail: await parseEml((await g.raw(id)).raw), providerId: id });
      if (pid) hit = await attempt(() => fetchOne(pid), 'provider_id');
      if (!hit && hint.messageId) hit = await attempt(async () => { const id = await g.findByRfcId(hint.messageId!); return id ? fetchOne(id) : null; }, 'message_id');
      if (!hit) {
        for (const ref of await g.listSince(new Date(Date.now() - ageDays * 86_400_000), 1500)) {
          const mail = await parseEml((await g.raw(ref.id)).raw);
          if (matches(mail)) { hit = { mail, mailbox: box, providerId: ref.id, via: 'search' }; break; }
        }
      }
    }
    if (hit) return hit;
  }
  return null;
}

/** Files a fetched mail's attachments on a job's shipment (Outlook only: the other providers give no id to re-read the message by). */
export async function fileOnShipment(deps: Deps, cfgs: ProviderConfigs, tenantId: string, found: FoundMail, shipmentId: string, actor: string) {
  if (found.mailbox.provider !== 'microsoft' || !cfgs.microsoft || !found.providerId) return null;
  return linkUnmatchedOutlook(deps, cfgs.microsoft, tenantId, found.mailbox.id, found.providerId, shipmentId, actor);
}
