import { expect, type Locator, type Page } from '@playwright/test';
import pg from 'pg';
import { deflateSync } from 'node:zlib';
import { AR } from '../../apps/web/lib/ar-strings';
import { apiSend } from './intake-support';
import type { Lang } from './support';

/**
 * Helpers for the compose spec (step 3c part 3): the fake provider's outbox (GET /__e2e/inbox/outbox: every mail a draft was SENT as, with its parts and headers), its failure switches, the direct database
 * moves a browser cannot make (forget the once-only notices, put a mailbox back on the read tier), Sara's footer, and a few locators. Test only.
 */
export const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
export const t = (lang: Lang, en: string): string => (lang === 'ar' ? (AR[en] ?? en) : en);

export interface SentMail {
  id: string; from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; text: string; html: string; messageId: string; inReplyTo: string | null; references: string[];
  attachments: Array<{ name: string; type: string; size: number; inline: boolean; contentId: string | null }>;
}
export const outbox = async (): Promise<{ mails: SentMail[]; calls: Array<{ address: string; op: string }> }> => (await fetch(`${API}/__e2e/inbox/outbox`)).json() as Promise<{ mails: SentMail[]; calls: Array<{ address: string; op: string }> }>;
/** The RFQ Send route's own outbox (the send door's fake): RFQ mail goes here, never to the plain outbox. */
export const rfqOutbox = async (): Promise<{ mails: Array<{ to: string[]; cc?: string[]; subject: string; text: string; html: string | null; inReplyTo?: string | null; attachments: Array<{ filename: string }> }> }> => (await fetch(`${API}/__e2e/outbox`)).json() as never;
export const composeDown = async (b: { send?: boolean; save?: boolean; sendDelayMs?: number }) => { await fetch(`${API}/__e2e/inbox/compose-down`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); };
/** The fake provider forgets every draft, sent mail and switch; the RFQ send door's outbox is emptied. */
export const resetAll = async () => {
  await fetch(`${API}/__e2e/inbox/reset`, { method: 'POST' });
  await fetch(`${API}/__e2e/inbox/down`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"on":false}' });
  await fetch(`${API}/__e2e/outbox`, { method: 'DELETE' });
};
export const fakeState = async (): Promise<{ boxes: Record<string, { messages: Array<{ id: string; subject: string; folder: string; read: boolean; flagged: boolean }> }>; writes: Array<{ address: string; id: string; op: string }> }> => (await fetch(`${API}/__e2e/inbox/state`)).json() as never;
export const draftsOf = async (address: string) => (await fakeState()).boxes[address]!.messages.filter((m) => m.folder === 'drafts');

/** The tenant's rows, as the database owner (the app role may not delete these rows or set a mailbox's tier). */
export async function asOwner<T>(f: (q: (sql: string, args?: unknown[]) => Promise<pg.QueryResult>) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    const tenant = (await c.query(`SELECT tenant_id FROM company_directory LIMIT 1`)).rows[0].tenant_id as string;
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
    const out = await f((sql, args) => c.query(sql, args));
    await c.query('COMMIT');
    return out;
  } finally { await c.end(); }
}
/** A person's once-only notices are forgotten (they will be shown again). */
export const forgetNotices = (email: string) => asOwner((q) => q(`DELETE FROM user_notice_seen WHERE user_id = (SELECT id FROM app_user WHERE email = $1)`, [email]));
/** A mailbox goes back to what the seed made it (read tier, sending off), with the provider the test wants. */
export const setMailbox = (address: string, o: { provider?: 'microsoft' | 'google' | 'imap'; tier?: 'read' | 'manage'; sendAllowed?: boolean }) =>
  asOwner((q) => q(`UPDATE mailbox SET provider = COALESCE($2, provider), mail_tier = COALESCE($3, mail_tier), send_allowed = COALESCE($4, send_allowed) WHERE address = $1`, [address, o.provider ?? null, o.tier ?? null, o.sendAllowed ?? null]));

// a real PNG built in memory (no file, nothing downloaded)
const crcTable = (() => { const x: number[] = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; x[n] = c >>> 0; } return x; })();
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]); };
export function png(w: number, h: number): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x40)])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

export const FOOTER_LINES: Record<Lang, string[]> = { en: ['Sara Coordinator', 'Gulf Forwarding Co W.L.L.'], ar: ['سارة المنسقة', 'شركة الخليج للشحن ذ.م.م'] };
/** Sara gets a footer of two lines and a logo (the page's own session). */
export async function giveFooter(page: Page, lang: Lang, lines: string[] = FOOTER_LINES[lang]) {
  await apiSend(page, 'PUT', '/me/footer', { mode: 'lines', lines });
  await apiSend(page, 'POST', '/me/footer/logo', { name: 'logo.png', data: png(240, 80).toString('base64') });
}
export const removeFooter = (page: Page) => apiSend(page, 'DELETE', '/me/footer').catch(() => undefined);

export const rows = (page: Page) => page.getByTestId('mail-row');
export const rowOf = (page: Page, text: string) => page.getByTestId('mail-row').filter({ hasText: text }).first();
export const goInbox = async (page: Page) => { await page.goto('/inbox'); await expect(rows(page).first()).toBeVisible(); };
export const openRow = async (page: Page, text: string) => { await rowOf(page, text).click(); await expect(page.getByTestId('conversation')).toBeVisible(); };
export const body = (page: Page): Locator => page.getByTestId('compose-body');
/** Types at the very start of the body (above the footer and the quoted original), where a person's own words go: the caret is put there by a range, so it does not depend on the platform's keys. */
export async function typeAtTop(page: Page, text: string) {
  await body(page).focus();
  await body(page).evaluate((el) => { const r = document.createRange(); r.setStart(el, 0); r.collapse(true); const s = window.getSelection()!; s.removeAllRanges(); s.addRange(r); });
  await page.keyboard.type(text);
}
export const saved = (page: Page) => expect(page.getByTestId('compose-saved')).toHaveAttribute('data-state', 'saved');
export const toCommon = async (page: Page) => { const sw = page.getByTestId('mailbox-switch'); await sw.selectOption({ label: (await sw.locator('option').allInnerTexts()).find((x) => x.includes('rfq@e2e.test'))! }); };

/**
 * The RFQs of the inbox scenarios (e2e/seed.ts "Bunch Trading <lang>") are other specs' fixtures: a mail sent or a draft made on one is removed again, and its stage put back, so inbox-rfq.spec.ts
 * finds them as the seed made them. Returns the function that does it (call it in afterEach).
 */
export async function guardBunch(customer: string): Promise<() => Promise<void>> {
  const since = await asOwner(async (q) => (await q(`SELECT now() AS t`)).rows[0].t as Date);
  const rfq = await asOwner(async (q) => (await q(`SELECT r.id, r.stage, r.status, r.customer_email_confirmed_at AS at, r.customer_email_confirmed_by AS by FROM rfq r JOIN customer c ON c.id = r.customer_id WHERE c.name = $1`, [customer])).rows[0] as { id: string; stage: string; status: string; at: Date | null; by: string | null });
  return () => asOwner(async (q) => {
    for (const table of ['rfq_message', 'rfq_mail_ref', 'rfq_mail_link']) await q(`DELETE FROM ${table} WHERE rfq_id = $1 AND created_at >= $2`, [rfq.id, since]);
    await q(`UPDATE rfq SET stage = $2, status = $3, customer_email_confirmed_by = NULL, customer_email_confirmed_at = $4 WHERE id = $1`, [rfq.id, rfq.stage, rfq.status, rfq.at]);
    await q(`UPDATE rfq SET customer_email_confirmed_by = $2 WHERE id = $1`, [rfq.id, rfq.by]);
  });
}
