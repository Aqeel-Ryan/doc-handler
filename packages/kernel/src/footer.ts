import { createHash } from 'node:crypto';
import type { Tx } from '@spot/db';
import { choiceValue, type ChoiceContext } from './choices.ts';

/** The footer's caps and its one picture reference (the HTML cleaner of @spot/mail uses the same numbers). */
export const FOOTER_LINES_MAX = 12;
export const FOOTER_LINE_MAX = 200;
/** The one picture a footer can show: the sender's own logo. In stored HTML it is this exact reference; the mail carries the picture inside (a cid part). */
export const LOGO_CID = 'marsa-footer-logo';


/**
 * THE footer (DECISIONS 36; step 3c part 2). Each coordinator has ONE footer of their own (table user_footer, migration 0044): their details and the company's, a logo, or the HTML footer they already use.
 * Every draft a person starts passes through here ONCE, when it is created:
 *   - ordinary mail (the provider's draft): `applyFooter` puts the footer into the HTML and text the provider holds, and the logo as an INLINE `cid:` picture (parts.inline); never a remote link;
 *   - RFQ mail: an rfq_message holds the words as text, so the footer is stored BESIDE them as a snapshot (`stampFooter`: columns footer_*, migration 0043). The content hash covers the snapshot
 *     (packages/quoting/src/send/hash.ts), the Send route builds text + HTML + the cid logo from it, and a footer changed after the draft was made is noticed at Send (409 footer_changed).
 * A person with no footer gets none (parts unchanged, no columns set). Lives in the kernel so every package that writes an rfq_message draft (intake, sourcing, quoting, outcome, Aqeel) can stamp it. `applyFooter` for provider drafts is in @spot/mail. Nothing here reads a mailbox or sends.
 */
export type FooterDraftKind =
  | 'plain.new' | 'plain.reply' | 'plain.replyAll' | 'plain.forward'
  | 'rfq.customer_reply' | 'rfq.partner_followup' | 'rfq.rfq_forward' | 'rfq.colleague_question'
  | 'rfq.quotation' | 'rfq.customer_questions' | 'rfq.partner_request' | 'rfq.partner_reminder' | 'rfq.customer_reminder' | 'rfq.partner_protection' | 'rfq.partner_booking' | 'rfq.handover';

/** The kinds that start a NEW mail (never a reply or a forward): the footer is always put on these. The others consult `footerOnReplies`. */
const NEW_MAIL_KINDS: readonly FooterDraftKind[] = ['plain.new', 'rfq.quotation', 'rfq.customer_questions', 'rfq.partner_request', 'rfq.partner_reminder', 'rfq.customer_reminder', 'rfq.colleague_question', 'rfq.partner_protection', 'rfq.partner_booking', 'rfq.handover'];

/**
 * THE decision point of the ask-once choice 9 (footer on replies and forwards too, or only on new mail): the person's saved answer (packages/kernel/src/choices.ts), else yes (the footer goes on everything,
 * as it did before the choice existed).
 */
export async function footerOnReplies(userId: string, ctx: ChoiceContext = {}): Promise<boolean> {
  return (await choiceValue(ctx, userId, 'footer_on_replies')) === 'all';
}

/** Where the logo bytes are read from (the private object store). The API gives its store, guarded. */
export interface FooterObjects { get(key: string): Promise<Uint8Array> }

export interface FooterContext {
  /** The tenant transaction of the caller (RFQ path). */
  tx?: Tx;
  /** Runs a function in the person's company (the plain path, where the port holds only the mailbox). */
  run?: <T>(f: (tx: Tx) => Promise<T>) => Promise<T>;
  /** The object store the logo is fetched from (plain path). Without it a footer with a logo cannot be applied: FooterUnavailable. */
  objects?: FooterObjects | null;
}

/** The footer could not be applied right now (the logo cannot be read). The API says so plainly (503) and nothing is made or sent. */
export class FooterUnavailable extends Error {}

export interface FooterRow {
  version: number; mode: 'lines' | 'html'; text_lines: string[]; html_clean: string; html_text: string;
  logo_key: string | null; logo_mime: 'image/png' | 'image/jpeg' | null; logo_bytes_len: number | null; logo_width: number | null; logo_height: number | null; logo_sha256: string | null;
}

export interface FooterLogoRef { key: string; type: 'image/png' | 'image/jpeg'; sha256: string; width: number; height: number; bytes: number }
/** One person's footer as it is put on one draft: the text, the HTML, the logo's identity, and the version it was taken at. */
export interface FooterSnapshot { userId: string; version: number; text: string; html: string; logo: FooterLogoRef | null }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Cleans a typed line: no control characters, no line breaks, at most 200 characters. */
export const cleanLine = (s: string): string => Array.from(String(s)).filter((c) => { const n = c.charCodeAt(0); return n >= 32 && n !== 127; }).join('').replace(/\s+/g, ' ').trim().slice(0, FOOTER_LINE_MAX);
/** The lines a person typed, cleaned: empty ones dropped, at most 12. */
export const cleanLines = (xs: readonly string[]): string[] => xs.map(cleanLine).filter(Boolean).slice(0, FOOTER_LINES_MAX);

export function logoRefOf(r: FooterRow): FooterLogoRef | null {
  return r.logo_key && r.logo_mime && r.logo_sha256 ? { key: r.logo_key, type: r.logo_mime, sha256: r.logo_sha256, width: r.logo_width ?? 0, height: r.logo_height ?? 0, bytes: r.logo_bytes_len ?? 0 } : null;
}

/** The footer as HTML and text. Lines are escaped text, one `<div dir="auto">` each (so an Arabic line reads right to left and an English one left to right); the logo, when there is one, is first. */
export function renderFooter(r: Pick<FooterRow, 'mode' | 'text_lines' | 'html_clean' | 'html_text'> & { logo: FooterLogoRef | null }): { html: string; text: string; usesLogo: boolean } | null {
  const logoTag = (l: FooterLogoRef) => `<img src="cid:${LOGO_CID}" alt="" width="${l.width}" height="${l.height}">`;
  if (r.mode === 'html') {
    const raw = r.html_clean.trim();
    if (!raw) return null;
    const uses = r.logo !== null && raw.includes(`cid:${LOGO_CID}`);
    const body = r.logo ? raw.replace(/<img\b[^>]*src="cid:marsa-footer-logo"[^>]*>/gi, logoTag(r.logo)) : raw.replace(/<img\b[^>]*src="cid:marsa-footer-logo"[^>]*>/gi, '');
    const text = r.html_text.trim();
    return { html: `<div data-marsa-footer="1"><hr>${body}</div>`, text, usesLogo: uses };
  }
  const lines = cleanLines(r.text_lines);
  if (!lines.length && !r.logo) return null;
  const html = `<div data-marsa-footer="1"><hr>${r.logo ? `<div>${logoTag(r.logo)}</div>` : ''}${lines.map((l) => `<div dir="auto">${esc(l)}</div>`).join('')}</div>`;
  return { html, text: lines.join('\n'), usesLogo: r.logo !== null };
}

/** Reads the person's footer (their own row: the company's row-level security and the user id), or null. */
async function loadRow(ctx: FooterContext, userId: string): Promise<FooterRow | null> {
  const q = async (tx: Tx) => ((await tx.query(`SELECT version, mode, text_lines, html_clean, html_text, logo_key, logo_mime, logo_bytes_len, logo_width, logo_height, logo_sha256 FROM user_footer WHERE user_id = $1`, [userId])).rows[0] ?? null) as FooterRow | null;
  if (ctx.tx) return q(ctx.tx);
  if (ctx.run) return ctx.run(q);
  return null;
}

/** The footer to put on a draft of this kind for this person, or null (no footer, or the kind does not take one). */
export async function footerSnapshot(kind: FooterDraftKind, userId: string, ctx: FooterContext = {}): Promise<FooterSnapshot | null> {
  if (!NEW_MAIL_KINDS.includes(kind) && !(await footerOnReplies(userId, ctx))) return null;
  const row = await loadRow(ctx, userId);
  if (!row) return null;
  const logo = logoRefOf(row);
  const r = renderFooter({ ...row, logo });
  if (!r) return null;
  return { userId, version: row.version, text: r.text, html: r.html, logo: r.usesLogo ? logo : null };
}

/** The logo's bytes from the private store; they must be the ones that were checked (the sha256 is on the row). */
export async function fetchLogo(objects: FooterObjects | null | undefined, logo: { key: string; sha256: string }): Promise<Uint8Array> {
  if (!objects) throw new FooterUnavailable('no file storage');
  let bytes: Uint8Array;
  try { bytes = await objects.get(logo.key); } catch (e) { throw new FooterUnavailable(e instanceof Error ? e.message : 'the logo could not be read'); }
  if (createHash('sha256').update(bytes).digest('hex') !== logo.sha256) throw new FooterUnavailable('the logo is not the one that was saved');
  return bytes;
}

/** The columns of an rfq_message that hold the footer (null for a draft without one). */
export interface FooterColumns { footer_user_id: string | null; footer_version: number | null; footer_text: string | null; footer_html: string | null; footer_logo_key: string | null; footer_logo_type: string | null; footer_logo_sha256: string | null }

export const footerColumns = (s: FooterSnapshot | null): FooterColumns => ({
  footer_user_id: s?.userId ?? null, footer_version: s?.version ?? null, footer_text: s?.text ?? null, footer_html: s?.html ?? null,
  footer_logo_key: s?.logo?.key ?? null, footer_logo_type: s?.logo?.type ?? null, footer_logo_sha256: s?.logo?.sha256 ?? null,
});

/** What the content hash covers of a draft's footer: the words and the logo's identity (its key and the sha256 of its bytes), and whose and which version it is. */
export const footerHashPart = (m: Partial<FooterColumns> | null | undefined): unknown =>
  m && m.footer_version != null ? [m.footer_user_id ?? null, m.footer_version, m.footer_text ?? '', m.footer_html ?? '', m.footer_logo_key ?? null, m.footer_logo_sha256 ?? null] : null;

/**
 * RFQ drafts: takes the person's footer and stores it WITH the draft (the columns of migration 0043). Called by every writer of an rfq_message draft right after the row is made
 * (apps/api/test/footer-writers.unit.test.ts lists every kind and fails when one is not covered). Returns the snapshot, or null when the person has no footer.
 */
export async function stampFooter(tx: Tx, messageId: string, kind: FooterDraftKind, userId: string | null): Promise<FooterSnapshot | null> {
  if (!userId) return null;
  const snap = await footerSnapshot(kind, userId, { tx });
  if (!snap) return null;
  const c = footerColumns(snap);
  await tx.query(
    `UPDATE rfq_message SET footer_user_id = $2, footer_version = $3, footer_text = $4, footer_html = $5, footer_logo_key = $6, footer_logo_type = $7, footer_logo_sha256 = $8 WHERE id = $1 AND status = 'draft'`,
    [messageId, c.footer_user_id, c.footer_version, c.footer_text, c.footer_html, c.footer_logo_key, c.footer_logo_type, c.footer_logo_sha256]);
  return snap;
}

/** Whose footer a draft made by `actor` on this RFQ carries: the person who acts, else (the worker's drafts) the RFQ's own coordinator. The Send route still compares it with whoever presses Send. */
export async function footerOwner(tx: Tx, actor: string, rfqId: string): Promise<string | null> {
  const m = /^user:([0-9a-f-]{36})$/i.exec(actor);
  if (m) return m[1]!;
  return ((await tx.query(`SELECT assignee_id FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.assignee_id as string | undefined) ?? null;
}
