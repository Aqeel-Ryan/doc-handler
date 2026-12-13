import { withTenant, type Db, type Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import type { ImapMailboxRow } from '../imap-mailbox.ts';

/** The mailbox row as the reader needs it (secrets included: it connects to the provider with them). `daily_day` is daily_date as 'YYYY-MM-DD'. */
export type ReadRow = ImapMailboxRow & { daily_day: string | null };

export const WORKER_ACTOR = 'system:mail-reader';

/** What the reader keeps in the mailbox row. Only state: cursor, counters, errors, tokens. Never the text of a mail. */
export interface PollStore {
  load(id: string): Promise<ReadRow | null>;
  /** The first poll of a mailbox with no window: it starts now, and stays so. */
  setWindow(id: string, at: Date): Promise<void>;
  /** After each mail the handler finished with. */
  progress(id: string, p: { cursor: string; validity: string | null; count: number; day: string }): Promise<void>;
  saveTokens(id: string, sealed: string): Promise<void>;
  /** A pass that ended without error. `cursor: undefined` leaves the cursor as it is. */
  done(id: string, p: { cursor?: string; validity: string | null; count: number; day: string; lastError: string | null; now: Date }): Promise<void>;
  /** Over the daily cap: say so in plain words; nothing else changes. */
  note(id: string, text: string): Promise<void>;
  failed(id: string, p: { failures: number; until: Date; lastError: string }): Promise<void>;
  /** A person must act (sign in again, fix the password...). */
  reconnect(id: string, p: { reason: string; lastError: string; failures?: number }): Promise<void>;
  /** The senders this mailbox's person trusts (their mail is read even from Junk). Optional: a store without it trusts nobody. */
  trusted?(id: string): Promise<Set<string>>;
}

/** Runs a function inside the mailbox's company. */
export type Run = <T>(f: (tx: Tx) => Promise<T>) => Promise<T>;

const isTx = (x: Db | Tx): x is Tx => 'release' in x;

/**
 * With a Db: the company is found through mailbox_registry and every step is its own short transaction (no transaction is held while a mail server is
 * being talked to). With a Tx: the caller's transaction is used as it is, so the state is saved when the caller commits.
 */
export function runnerFor(x: Db | Tx, mailboxId: string): { run: Run; known: () => Promise<boolean> } {
  if (isTx(x)) return { run: (f) => f(x), known: async () => true };
  let tenant: Promise<string | null> | null = null;
  const find = () => (tenant ??= x.query(`SELECT tenant_id FROM mailbox_registry WHERE mailbox_id = $1`, [mailboxId]).then((r) => (r.rows[0]?.tenant_id as string | undefined) ?? null));
  return {
    run: async (f) => {
      const t = await find();
      if (!t) throw new Error('mailbox not found');
      return withTenant(x, t, f);
    },
    known: async () => !!(await find()),
  };
}

export function pgStore(run: Run): PollStore {
  const q = (sql: string, args: unknown[]) => run((tx) => tx.query(sql, args)).then(() => undefined);
  return {
    load: (id) => run(async (tx) => (await tx.query(`SELECT *, to_char(daily_date, 'YYYY-MM-DD') AS daily_day FROM mailbox WHERE id = $1`, [id])).rows[0] ?? null),
    setWindow: (id, at) => q(`UPDATE mailbox SET window_start = COALESCE(window_start, $2) WHERE id = $1`, [id, at]),
    progress: (id, p) => q(`UPDATE mailbox SET cursor = $2, cursor_validity = $3, daily_count = $4, daily_date = $5 WHERE id = $1`, [id, p.cursor, p.validity, p.count, p.day]),
    saveTokens: (id, sealed) => q(`UPDATE mailbox SET token_ciphertext = $2, updated_at = now() WHERE id = $1`, [id, sealed]),
    done: (id, p) => q(
      `UPDATE mailbox SET cursor = COALESCE($2, cursor), cursor_validity = $3, daily_count = $4, daily_date = $5, failures = 0, backoff_until = NULL,
         last_error = $6, last_sync_at = $7, updated_at = now() WHERE id = $1`,
      [id, p.cursor ?? null, p.validity, p.count, p.day, p.lastError, p.now]),
    note: (id, text) => q(`UPDATE mailbox SET last_error = $2, updated_at = now() WHERE id = $1`, [id, text]),
    failed: (id, p) => q(`UPDATE mailbox SET failures = $2, backoff_until = $3, last_error = $4, updated_at = now() WHERE id = $1`, [id, p.failures, p.until, p.lastError]),
    trusted: (id) => run(async (tx) => new Set((await tx.query(`SELECT t.address FROM user_trusted_sender t JOIN mailbox m ON m.user_id = t.user_id AND m.tenant_id = t.tenant_id WHERE m.id = $1 AND m.kind = 'personal'`, [id])).rows.map((r) => String(r.address)))),
    reconnect: (id, p) => run(async (tx) => {
      await tx.query(
        `UPDATE mailbox SET status = 'reconnect_needed', status_reason = $2, last_error = $3, failures = COALESCE($4, failures), updated_at = now() WHERE id = $1`,
        [id, p.reason, p.lastError, p.failures ?? null]);
      await audit(tx, { actor: WORKER_ACTOR, action: 'mailbox.reconnect_needed', entity: 'mailbox', entityId: id, data: { reason: p.reason } });
    }),
  };
}
