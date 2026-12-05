import { htmlToText } from '../html.ts';
import { sanitizeMailHtml } from '../html-sanitize.ts';
import type { InboxAddress, InboxMessage } from '../inbox/types.ts';
import { normaliseAddress } from '../parse.ts';
import { footerTextBlock } from './footer.ts';
import { ComposeInvalid, LIMIT, type DraftPatch, type StartArgs } from './types.ts';

/** Pure helpers for the compose path: subjects, recipients, the quoted original, the two body parts. Nothing here reads a mailbox or sends. */

/** "Re: x" once, whatever the original carried ("RE:", "Re: Re:", "Fwd:", "FW:", "SV:"): only the prefix is touched, the words after it never. */
const PREFIX = /^\s*(?:(?:re|fwd?|sv|aw|vs|antw|ref)\s*(?:\[\d+\])?\s*:\s*)+/i;
export const stripPrefixes = (subject: string): string => subject.replace(PREFIX, '').trim();
export const replySubject = (s: string): string => `Re: ${stripPrefixes(s)}`.trim();
export const forwardSubject = (s: string): string => `Fwd: ${stripPrefixes(s)}`.trim();

const lower = (x: string) => x.trim().toLowerCase();

export interface RecipientPlan { to: string[]; cc: string[] }

/**
 * Who a reply goes to. `own`: the sending mailbox's address (never a recipient of its own reply). `common`: the company's common mailbox address, or null.
 *   reply      the sender (Reply-To is not read: the inbox port does not carry it; From it is). A mail the person sent themselves is answered to its own To.
 *   replyAll   the sender, then everyone else on To, with the Cc of the original; own address and the common mailbox out of To and Cc (the common one is put back in Cc by the Cc rule below).
 *   the Cc rule (COMMON_CC_DEFAULT, item 4 of the brief): when the mail sits in the common mailbox, or the common mailbox was on it, and `ccCommon` is on, the common mailbox's address is in Cc.
 */
export function replyRecipients(kind: 'reply' | 'replyAll', msg: Pick<InboxMessage, 'from' | 'to' | 'cc'>, o: { own: string; common: string | null; fromCommon: boolean; ccCommon: boolean }): RecipientPlan {
  const own = lower(o.own), common = o.common ? lower(o.common) : null;
  const seen = new Set<string>();
  const take = (a: InboxAddress | null): string[] => {
    const addr = a ? normaliseAddress(a.address) : null;
    if (!addr || addr === own || addr === common || seen.has(addr)) return [];
    seen.add(addr);
    return [addr];
  };
  const fromOwn = !!msg.from && lower(msg.from.address) === own;
  const to = (kind === 'reply' ? (fromOwn ? msg.to : [msg.from]) : [msg.from, ...msg.to]).flatMap(take);
  const cc = kind === 'replyAll' ? msg.cc.flatMap(take) : [];
  const involvesCommon = o.fromCommon || [msg.from, ...msg.to, ...msg.cc].some((a) => !!a && !!common && lower(a.address) === common);
  if (common && o.ccCommon && involvesCommon && !seen.has(common)) cc.push(common);
  return { to, cc };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const who = (a: InboxAddress | null) => (a ? (a.name ? `${a.name} <${a.address}>` : a.address) : '');
const whenOf = (iso: string | null) => (iso ? new Date(iso).toUTCString() : '');

/** The quoted original under a reply: HTML (the already-sanitised original inside a blockquote) and its plain-text twin ("> " lines). Fetched live; never stored by MARSA. */
export function quotedOriginal(m: InboxMessage): { html: string; text: string } {
  const head = `On ${whenOf(m.receivedAt)}, ${who(m.from)} wrote:`;
  const body = m.html ? sanitizeMailHtml(m.html) : `<div>${esc(m.text).replace(/\r?\n/g, '<br>')}</div>`;
  return {
    html: `<div>${esc(head)}</div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${body}</blockquote>`,
    text: `${head}\n${(m.text || htmlToText(m.html ?? '')).split(/\r?\n/).map((l) => `> ${l}`).join('\n')}`,
  };
}

/** The forwarded block above a forwarded mail's words. */
export function forwardedOriginal(m: InboxMessage): { html: string; text: string } {
  const lines = [['From', who(m.from)], ['Date', whenOf(m.receivedAt)], ['Subject', m.subject], ['To', m.to.map(who).join(', ')], ...(m.cc.length ? [['Cc', m.cc.map(who).join(', ')]] : [])] as Array<[string, string]>;
  const body = m.html ? sanitizeMailHtml(m.html) : `<div>${esc(m.text).replace(/\r?\n/g, '<br>')}</div>`;
  return {
    html: `<div>---------- Forwarded message ----------<br>${lines.map(([k, v]) => `${k}: ${esc(v)}`).join('<br>')}</div><br>${body}`,
    text: `---------- Forwarded message ----------\n${lines.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${m.text || htmlToText(m.html ?? '')}`,
  };
}

/** A typed text as the HTML of the same words (escaped, one `<br>` per line break, direction left to the reader's program). */
export const textToHtml = (t: string): string => `<div dir="auto">${esc(t).replace(/\r?\n/g, '<br>')}</div>`;

/**
 * THE ONE FUNCTION that makes the plain-text part of an HTML body on autosave (creation builds it in insertFooter from the same `footerTextBlock`). The footer block of the HTML (`data-marsa-footer`)
 * becomes "-- " and its lines, so the separator survives every save; the person's words and a quoted original keep their own text.
 */
export function plainTextOf(html: string): string {
  const open = /<div\b[^>]*\bdata-marsa-footer\b[^>]*>/i.exec(html);
  if (!open) return htmlToText(html);
  let depth = 1, i = open.index + open[0].length;
  const tag = /<(\/?)div\b[^>]*>/gi; tag.lastIndex = i;
  let end = html.length, m: RegExpExecArray | null;
  while ((m = tag.exec(html))) { depth += m[1] ? -1 : 1; if (depth === 0) { end = m.index; i = m.index + m[0].length; break; } }
  const before = htmlToText(html.slice(0, open.index)).replace(/\s+$/, '');
  const inner = htmlToText(html.slice(open.index + open[0].length, end).replace(/<hr\b[^>]*>/gi, '')).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join('\n');
  const after = htmlToText(html.slice(depth === 0 ? i : html.length)).replace(/^\s+/, '');
  return `${before ? `${before}\n\n` : '\n\n'}${footerTextBlock(inner)}${after ? `\n\n${after}` : ''}`;
}

/** The two body parts from what the editor sent: HTML is sanitised on the way in and its text twin generated; text alone becomes HTML. At least one is needed. */
export function bodyParts(p: { html?: string; text?: string }): { html: string; text: string } {
  if (p.html !== undefined) {
    if (p.html.length > LIMIT.bodyChars) throw new ComposeInvalid('too_big', 'The text is too long.');
    const html = sanitizeMailHtml(p.html);
    return { html, text: plainTextOf(html) };
  }
  const text = p.text ?? '';
  if (text.length > LIMIT.bodyChars) throw new ComposeInvalid('too_big', 'The text is too long.');
  return { html: textToHtml(text), text };
}

/** Addresses from a patch: each must be a plain address (a display name is never needed to send), no duplicates, a sane count. */
export function cleanAddresses(list: string[] | undefined): string[] | undefined {
  if (!list) return undefined;
  const out: string[] = [];
  for (const raw of list) {
    const a = normaliseAddress(raw);
    if (!a) throw new ComposeInvalid('bad_address', `“${String(raw).slice(0, 80)}” is not an email address.`);
    if (!out.includes(a)) out.push(a);
  }
  if (out.length > LIMIT.recipients) throw new ComposeInvalid('too_many', 'Too many recipients.');
  return out;
}

/** The patch, checked and normalised once for every provider. */
export function checkPatch(p: DraftPatch): { to?: string[]; cc?: string[]; bcc?: string[]; subject?: string; body?: { html: string; text: string } } {
  if (p.subject !== undefined && p.subject.length > LIMIT.subjectChars) throw new ComposeInvalid('too_big', 'The subject is too long.');
  if (p.html !== undefined && p.text !== undefined) throw new ComposeInvalid('too_big', 'Send the text or the HTML, not both.');
  return {
    ...(p.to !== undefined ? { to: cleanAddresses(p.to) } : {}), ...(p.cc !== undefined ? { cc: cleanAddresses(p.cc) } : {}), ...(p.bcc !== undefined ? { bcc: cleanAddresses(p.bcc) } : {}),
    ...(p.subject !== undefined ? { subject: p.subject.replace(/[\r\n]+/g, ' ').trim() } : {}),
    ...(p.html !== undefined || p.text !== undefined ? { body: bodyParts(p) } : {}),
  };
}

/** The first draft of a reply or forward: recipients, subject, the headers that keep the thread, and the body (a blank line for the person's words, then the quoted or forwarded original). */
export function firstDraft(a: Exclude<StartArgs, { kind: 'new' }>, own: string): { to: string[]; cc: string[]; subject: string; html: string; text: string; inReplyTo: string | null; references: string[] } {
  const m = a.source.message;
  if (a.kind === 'forward') {
    const f = forwardedOriginal(m);
    return { to: [], cc: [], subject: forwardSubject(m.subject), html: `<div><br></div>${f.html}`, text: `\n\n${f.text}`, inReplyTo: null, references: [] };
  }
  const r = replyRecipients(a.kind, m, { own, common: a.commonAddress, fromCommon: a.source.fromCommon, ccCommon: a.ccCommon });
  const q = quotedOriginal(m);
  const id = m.messageIdHeader;
  return { to: r.to, cc: r.cc, subject: replySubject(m.subject), html: `<div><br></div>${q.html}`, text: `\n\n${q.text}`, inReplyTo: id ?? null, references: [...(m.references ?? []), ...(id && !(m.references ?? []).includes(id) ? [id] : [])].slice(-20) };
}
