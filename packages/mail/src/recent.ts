import { withoutViewer, withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import type { ProviderConfigs } from './connector.ts';
import { recentImap } from './imap-sync.ts';
import { outlookFor } from './outlook-sync.ts';
import { parseEml, type ParsedMail } from './parse.ts';
import { gmailFor, loadMailbox } from './sync.ts';

/**
 * Every recent mail of one connected mailbox, parsed, handed to `each`. For a one-off re-read (a backfill): read-only, no cursor moves, nothing is
 * stored here. Returns how many mails were read, or null when the mailbox cannot be read now (not connected, or its provider is not set up).
 */
export async function recentMail(deps: Deps, cfgs: ProviderConfigs, tenantId: string, mailboxId: string, days: number, max: number, each: (mail: ParsedMail) => Promise<void>): Promise<number | null> {
  const mb = await withoutViewer(() => withTenant(deps.db, tenantId, (tx) => loadMailbox(tx, mailboxId)));
  if (!mb || mb.status !== 'connected') return null;
  const since = new Date(Date.now() - days * 86_400_000);
  if (mb.provider === 'imap') return recentImap(deps, tenantId, mailboxId, days, max, each);
  if (mb.provider === 'microsoft') {
    if (!cfgs.microsoft) return null;
    const o = outlookFor(deps.db, cfgs.microsoft, mb);
    let n = 0;
    for (const ref of (await o.listSince(since)).slice(-max)) { await each(await parseEml((await o.message(ref.id)).raw)); n++; }
    return n;
  }
  if (!cfgs.google) return null;
  const g = gmailFor(deps.db, cfgs.google, mb);
  let n = 0;
  for (const ref of await g.listSince(since, max)) { await each(await parseEml((await g.raw(ref.id)).raw)); n++; }
  return n;
}
