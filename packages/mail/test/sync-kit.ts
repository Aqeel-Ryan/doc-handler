import { randomUUID } from 'node:crypto';
import { encryptJson, encryptTokens, passwordBind, type PollStore, type ReadRow, type Tokens } from '../src/index.ts';

/** Helpers for the reader tests: synthetic mail, a mailbox row, and an in-memory store of the mailbox state (the database test uses the real one). */

export interface MailSpec { id?: string; from?: string; fromName?: string; replyTo?: string; to?: string; subject?: string; body?: string; html?: string; auth?: string[]; extra?: string[]; attach?: Array<{ name: string; type: string; data: Buffer }> }

/** A small RFC 822 mail. `auth` lines become Authentication-Results headers, top first. */
export function mime(s: MailSpec = {}): string {
  const id = s.id ?? `${randomUUID().slice(0, 8)}@sender.example`;
  const head = [
    ...(s.auth ?? []).map((a) => `Authentication-Results: ${a}`),
    `Message-ID: <${id}>`, 'Date: Tue, 01 Dec 2026 09:00:00 +0300',
    `From: ${s.fromName ? `"${s.fromName}" ` : ''}<${s.from ?? 'buyer@customer.example'}>`, ...(s.replyTo ? [`Reply-To: ${s.replyTo}`] : []),
    `To: ${s.to ?? 'person@example.test'}`, `Subject: ${s.subject ?? 'Rate request'}`, 'MIME-Version: 1.0', ...(s.extra ?? []),
  ];
  const B = 'SYNC-TEST-BOUNDARY';
  const text = s.html && !s.body ? null : (s.body ?? 'Please quote 1x40HC Jebel Ali to Hamad.');
  const parts: string[] = [];
  if (text !== null) parts.push(`Content-Type: text/plain; charset=utf-8\r\n\r\n${text}`);
  if (s.html) parts.push(`Content-Type: text/html; charset=utf-8\r\n\r\n${s.html}`);
  for (const a of s.attach ?? []) parts.push(`Content-Type: ${a.type}; name="${a.name}"\r\nContent-Disposition: attachment; filename="${a.name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${a.data.toString('base64')}`);
  return `${head.join('\r\n')}\r\nContent-Type: multipart/mixed; boundary="${B}"\r\n\r\n${parts.map((p) => `--${B}\r\n${p}\r\n`).join('')}--${B}--\r\n`;
}

export const GOOGLE_PASS = 'mx.google.com; dkim=pass header.i=@customer.example; spf=pass smtp.mailfrom=buyer@customer.example; dmarc=pass (p=REJECT) header.from=customer.example';

export function row(over: Partial<ReadRow> & { provider: ReadRow['provider'] }): ReadRow {
  const id = over.id ?? randomUUID();
  return {
    id, tenant_id: randomUUID(), user_id: randomUUID(), kind: 'personal', address: 'person@example.test', status: 'connected', status_reason: null,
    token_ciphertext: null, scopes: [], sync_state: 'active', paused: false, window_start: new Date(Date.now() - 3_600_000), cursor: null, cursor_validity: null,
    daily_cap: 500, daily_count: 0, daily_date: null, daily_day: null, backoff_until: null, failures: 0, send_allowed: false, send_paused: false, hourly_send_cap: 20,
    imap_host: null, imap_port: null, imap_security: null, smtp_host: null, smtp_port: null, smtp_security: null, username: null, password_ciphertext: null,
    preset: null, save_sent_copy: true, sent_folder: null,
    ...over,
  } as unknown as ReadRow;
}

export const tokensFor = (id: string, access: string, scope = 'x'): string => {
  const t: Tokens = { access_token: access, refresh_token: 'rt', expires_at: Date.now() + 3_600_000, scope };
  return encryptTokens(t, id);
};
export const passwordFor = (id: string, password: string) => encryptJson({ password }, passwordBind(id));

/** The mailbox state held in memory: the same operations as the database store. */
export class MemoryStore implements PollStore {
  audits: string[] = [];
  constructor(public mb: ReadRow) {}
  async load(id: string) { return id === this.mb.id ? { ...this.mb } : null; }
  async setWindow(_id: string, at: Date) { this.mb.window_start ??= at; }
  async progress(_id: string, p: { cursor: string; validity: string | null; count: number; day: string }) { Object.assign(this.mb, { cursor: p.cursor, cursor_validity: p.validity, daily_count: p.count, daily_day: p.day }); }
  async saveTokens(_id: string, sealed: string) { this.mb.token_ciphertext = sealed; }
  async done(_id: string, p: { cursor?: string; validity: string | null; count: number; day: string; lastError: string | null; now: Date }) {
    Object.assign(this.mb, { ...(p.cursor !== undefined ? { cursor: p.cursor } : {}), cursor_validity: p.validity, daily_count: p.count, daily_day: p.day, failures: 0, backoff_until: null, last_error: p.lastError });
  }
  async note(_id: string, text: string) { (this.mb as unknown as Record<string, unknown>).last_error = text; }
  async failed(_id: string, p: { failures: number; until: Date; lastError: string }) { Object.assign(this.mb, { failures: p.failures, backoff_until: p.until, last_error: p.lastError }); }
  async reconnect(_id: string, p: { reason: string; lastError: string; failures?: number }) {
    Object.assign(this.mb, { status: 'reconnect_needed', status_reason: p.reason, last_error: p.lastError, ...(p.failures ? { failures: p.failures } : {}) });
    this.audits.push(p.reason);
  }
}
