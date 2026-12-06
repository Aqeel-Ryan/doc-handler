import { uiText } from './tr';

// Composing mail from the inbox (step 3c, part 3). The shapes the compose routes answer with (apps/api/src/modules/inbox/compose.controller.ts) and the small pure rules the screens use.
// Everything about a mail (addresses, subject, text, file names) lives in the page's MEMORY only: no localStorage, sessionStorage, IndexedDB, cookie, URL or console line ever holds it. The only copy kept
// anywhere is the PROVIDER's own draft, saved through the draft routes.

export interface ComposeAttachment { id: string; name: string; type: string; size: number; inline: boolean }
/** One provider draft (GET/PUT .../drafts/:id). Every save of a Gmail or IMAP draft REPLACES the message: always use the `id` the last answer carried. */
export interface ComposeDraft {
  id: string; mailboxId: string; from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; html: string; text: string;
  attachments: ComposeAttachment[]; attachmentBytes: number; inReplyTo: string | null; references: string[]; threadId: string | null; messageIdHeader: string | null;
  notices?: ComposeNotices;
}
/** What reply, reply all and forward answer: the SERVER decides the path per mail. */
export type StartAnswer =
  | { mode: 'plain'; mailboxId: string; draft: ComposeDraft }
  | { mode: 'rfq'; rfqId: string; reference: string; messageId: string; kind: 'customer_reply' | 'rfq_forward' | 'partner_followup' | string };
export type ComposeKind = 'reply' | 'replyAll' | 'forward' | 'new';

/** GET /inbox/compose-hints */
export interface ComposeHints { footerOffer: boolean }
/** GET /inbox/notices */
export interface NoticesAnswer { notices: Record<string, { seen: boolean }> }
export const NOTICE_MANAGE = 'manage_consent_needed';
export const NOTICE_FOOTER = 'footer_setup_offer';

export const FILE_MAX = 20 * 1024 * 1024;
export const TOTAL_MAX = 25 * 1024 * 1024;
export const AUTOSAVE_MS = 2000;

// ───────────────────────── addresses ─────────────────────────

/** A plain address (the server checks again, and a display name is never needed to send). */
export const isEmail = (s: string): boolean => s.length <= 320 && /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\.]{2,}$/.test(s);

/**
 * What the person typed in a recipient box: addresses separated by commas, semicolons, spaces or line breaks, each possibly written "Name <a@b.test>". Returns the addresses (lower case, once each, in order)
 * and the pieces that are not an address. Nothing is dropped silently: an invalid piece is reported so the screen can say which.
 */
export function parseRecipients(text: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = []; const invalid: string[] = [];
  const pieces = text.replace(/<([^<>]*)>/g, ' <$1> ').split(/[,;\n\r\t]+/).map((p) => p.trim()).filter(Boolean);
  for (const piece of pieces) {
    const angle = /<([^<>]+)>/.exec(piece);
    const candidates = angle ? [angle[1]!.trim()] : piece.split(/\s+/);
    for (const c of candidates) {
      const a = c.replace(/^mailto:/i, '').toLowerCase();
      if (!a) continue;
      if (isEmail(a)) { if (!valid.includes(a)) valid.push(a); } else if (!invalid.includes(c)) invalid.push(c);
    }
  }
  return { valid, invalid };
}

/** The addresses as the recipient box shows them. */
export const recipientText = (list: string[]): string => list.join(', ');

/** The three recipient boxes together: how many people it goes to, and whether any piece is not an address. */
export function recipientSummary(f: { to: string; cc: string; bcc: string }): { count: number; invalid: string[]; to: string[]; cc: string[]; bcc: string[] } {
  const to = parseRecipients(f.to), cc = parseRecipients(f.cc), bcc = parseRecipients(f.bcc);
  const all = new Set([...to.valid, ...cc.valid, ...bcc.valid]);
  return { count: all.size, invalid: [...to.invalid, ...cc.invalid, ...bcc.invalid], to: to.valid, cc: cc.valid, bcc: bcc.valid };
}

/** The Send button works only with at least one address, no piece that is not an address, and nothing in the way (a send in progress). */
export const canSend = (o: { count: number; invalid: string[]; sending: boolean; blocked?: boolean }): boolean => o.count > 0 && o.invalid.length === 0 && !o.sending && !o.blocked;

// ───────────────────────── files ─────────────────────────

/** Whether a file fits (20 MB a file, 25 MB together, counting the files already on the draft; the footer's inline logo does not count). */
export function fileRoom(existing: Array<{ size: number; inline: boolean }>, add: number): { ok: true } | { ok: false; why: 'file' | 'total' | 'empty' } {
  if (add <= 0) return { ok: false, why: 'empty' };
  if (add > FILE_MAX) return { ok: false, why: 'file' };
  const have = existing.filter((f) => !f.inline).reduce((n, f) => n + f.size, 0);
  return have + add > TOTAL_MAX ? { ok: false, why: 'total' } : { ok: true };
}
export const FILE_WORDS = {
  file: uiText('That file is larger than 20 MB, so it was not added.'),
  total: uiText('The files together would be larger than 25 MB, so it was not added.'),
  empty: uiText('That file is empty, so it was not added.'),
} as const;

/** A file as base64 (no data: prefix), for the attachment route. The bytes pass through memory only. */
export async function fileToBase64(file: Blob): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

// ───────────────────────── the body ─────────────────────────

const LOGO_CID = 'cid:marsa-footer-logo';
/** The editor shows the footer's logo from the person's own footer (a data URL); the draft refers to it as cid:marsa-footer-logo. */
export const showLogo = (html: string, dataUrl: string | null): string => (dataUrl ? html.split(LOGO_CID).join(dataUrl) : html);
/** Back to the draft's own form before saving: the picture goes inside the mail as cid, never as a data URL. */
export const keepLogoCid = (html: string, dataUrl: string | null): string => (dataUrl ? html.split(dataUrl).join(LOGO_CID) : html);

/**
 * The draft's HTML as the editor may show it. The server has sanitised it already; this is the second wall for the DISPLAY: a picture that would be fetched from the internet (the quoted original's
 * tracking pixels) is not loaded in the editor (it is replaced by its description, if it had one), so writing a reply never tells the sender anything. Pictures inside the mail (cid:, data:) stay.
 */
export function editorHtml(html: string, logoDataUrl: string | null): string {
  const shown = showLogo(html, logoDataUrl);
  return shown.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const url = (src?.[1] ?? src?.[2] ?? src?.[3] ?? '').trim();
    if (/^(?:data:image\/|cid:)/i.test(url)) return tag;
    const alt = /\balt\s*=\s*"([^"]*)"/i.exec(tag)?.[1];
    return alt ? `<span>${alt}</span>` : '';
  });
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** What a paste puts in the editor: the PLAIN TEXT of what was copied (never its HTML), line breaks kept. A paste cannot bring a script, a style, a remote picture or a tracking link in. */
export const pastedText = (text: string): string => esc(text.replace(/\r\n?/g, '\n')).replace(/\n/g, '<br>');

/** A link the toolbar may make: http, https or mailto only (a bare address gets https). */
export function safeLink(input: string): string | null {
  const v = input.trim();
  if (!v || /\s/.test(v)) return null;
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(v)) return v;
  if (/^https?:\/\/[^\s/$.?#][^\s]*$/i.test(v)) return v;
  if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:[/?#][^\s]*)?$/i.test(v)) return `https://${v}`;
  return null;
}

/** Whether the footer block is still in the body (the person may delete it from one draft; nothing puts it back). */
export const hasFooterBlock = (html: string): boolean => /data-marsa-footer/.test(html);

// ───────────────────────── what the person is told ─────────────────────────

/** The plain words for a refusal by its code (the server's own sentence is shown; these are for the codes that need an action beside them). */
/** What a hand-written mail on an RFQ's mail says to the person (decision 42): words only, never a block. */
export interface ComposeNotices { partnerSeesCustomerMail: boolean; openMatch: string[] }
export type ComposeFailure = 'manage_needed' | 'need_own_mailbox' | 'rfq_mail' | 'rfq_not_yours' | 'already_sent' | 'draft_gone' | 'send_not_allowed' | 'send_paused' | 'reconnect_needed' | 'forward_to_partner' | 'other';
export const failureOf = (code: string | null | undefined): ComposeFailure => {
  switch (code) {
    case 'manage_needed': case 'read_only': return 'manage_needed';
    case 'need_own_mailbox': case 'rfq_mail': case 'rfq_not_yours': case 'already_sent': case 'draft_gone': case 'send_not_allowed': case 'send_paused': case 'reconnect_needed': case 'forward_to_partner': return code;
    default: return 'other';
  }
};
