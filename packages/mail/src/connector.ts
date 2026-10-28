import { withoutViewer, withTenant, type Db } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import type { GoogleConfig, Tokens } from './google.ts';
import type { ImapOptions } from './imap.ts';
import {
  connectImapMailbox, disconnectImap, linkUnmatchedImap, previewImap, syncImap, unmatchedImap, type ImapConnectInput,
} from './imap-sync.ts';
import { pauseMailbox, publicMailbox } from './mailbox-core.ts';
import {
  connectMailbox, disconnectMailbox, linkUnmatched, previewMailbox, startMailbox, syncMailbox, unmatchedMail, type Preview, type SyncHooks, type SyncResult,
} from './sync.ts';

/**
 * One interface for every mailbox provider (Google, IMAP/SMTP; Outlook can adopt it), and one contract
 * test suite (apps/api/test/connector-contract.ts) every connector passes.
 *
 * Sending is deliberately NOT part of this interface: it lives behind '@marsa/mail/send', which only the
 * "Send now" route imports, so nothing that reads mail (the worker) can reach it.
 */
export type Provider = 'google' | 'imap';

export interface UnmatchedItem { provider_id: string; subject: string; from: string | null; date: string | null; attachments: number }

export interface MailConnector<ConnectInput> {
  readonly provider: Provider;
  connect(input: ConnectInput): Promise<{ id: string; address: string }>;
  /** Dry run: what would link. Stores nothing about mail. */
  preview(tenantId: string, mailboxId: string, days?: number): Promise<Preview>;
  start(tenantId: string, mailboxId: string, includeDays: 0 | 14, actor: string): Promise<boolean>;
  sync(tenantId: string, mailboxId: string, now?: Date, hooks?: SyncHooks): Promise<SyncResult>;
  pause(tenantId: string, mailboxId: string, paused: boolean, actor: string): Promise<void>;
  disconnect(tenantId: string, mailboxId: string, actor: string): Promise<boolean>;
  /** Fields safe for the browser (never a token or password). */
  status(tenantId: string, mailboxId: string): Promise<Record<string, unknown> | null>;
  unmatched(tenantId: string, mailboxId: string): Promise<UnmatchedItem[]>;
  linkUnmatched(tenantId: string, mailboxId: string, providerId: string, shipmentId: string, actor: string): ReturnType<typeof linkUnmatched>;
}

const status = (db: Db) => (tenantId: string, mailboxId: string) => withTenant(db, tenantId, (tx) => publicMailbox(tx, mailboxId));

export interface GoogleConnectInput { tenantId: string; userId: string; actor: string; tokens: Tokens; purpose: 'read' | 'send' }

export function googleConnector(deps: Deps, cfg: GoogleConfig | null): MailConnector<GoogleConnectInput> {
  const need = () => { if (!cfg) throw new Error('Google is not set up yet.'); return cfg; };
  return {
    provider: 'google',
    connect: (a) => connectMailbox(deps, need(), a),
    preview: (t, id, days = 14) => previewMailbox(deps, need(), t, id, days),
    start: (t, id, d, actor) => startMailbox(deps, t, id, d, actor),
    sync: (t, id, now, hooks) => syncMailbox(deps, need(), t, id, now, hooks),
    pause: (t, id, p, actor) => pauseMailbox(deps, t, id, p, actor),
    disconnect: (t, id, actor) => disconnectMailbox(deps, cfg, t, id, actor),
    status: status(deps.db),
    unmatched: (t, id) => unmatchedMail(deps, need(), t, id),
    linkUnmatched: (t, id, pid, sid, actor) => linkUnmatched(deps, need(), t, id, pid, sid, actor),
  };
}

export function imapConnector(deps: Deps, opts: ImapOptions = {}): MailConnector<ImapConnectInput> {
  return {
    provider: 'imap',
    connect: (a) => connectImapMailbox(deps, a, opts),
    preview: (t, id, days = 14) => previewImap(deps, t, id, days, 200, opts),
    start: (t, id, d, actor) => startMailbox(deps, t, id, d, actor),
    sync: (t, id, now, hooks) => syncImap(deps, t, id, now, hooks, opts),
    pause: (t, id, p, actor) => pauseMailbox(deps, t, id, p, actor),
    disconnect: (t, id, actor) => disconnectImap(deps, t, id, actor),
    status: status(deps.db),
    unmatched: (t, id) => unmatchedImap(deps, t, id, 14, 50, opts),
    linkUnmatched: (t, id, pid, sid, actor) => linkUnmatchedImap(deps, t, id, pid, sid, actor, opts),
  };
}

/** The connector for a mailbox's provider. */
export function connectorFor(deps: Deps, provider: string, google: GoogleConfig | null): MailConnector<never> {
  return (provider === 'imap' ? imapConnector(deps) : googleConnector(deps, google)) as MailConnector<never>;
}

/**
 * Called by the mail worker on a timer: every registered mailbox, each inside its own tenant, through its
 * provider's connector. Google mailboxes are skipped while Google is not set up.
 */
export async function syncAllMailboxes(deps: Deps, google: GoogleConfig | null, hooks: SyncHooks = {}) {
  const rows = (await deps.db.query(`SELECT mailbox_id, tenant_id FROM mailbox_registry`)).rows;
  const out = [];
  for (const r of rows) {
    const provider = await withoutViewer(() => withTenant(deps.db, r.tenant_id, async (tx) =>
      (await tx.query(`SELECT provider FROM mailbox WHERE id = $1 AND status = 'connected'`, [r.mailbox_id])).rows[0]?.provider as string | undefined));
    if (!provider || (provider === 'google' && !google)) continue;
    out.push({ mailbox: r.mailbox_id as string, provider, ...(await connectorFor(deps, provider, google).sync(r.tenant_id, r.mailbox_id, new Date(), hooks)) });
  }
  return out;
}
