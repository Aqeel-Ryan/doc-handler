import { uiText } from './tr';

// The shapes the inbox routes answer with (apps/api/src/modules/inbox). Types only: the inbox screen is built on top of these in the next step.
// Everything here is fetched live from the person's mail provider for one request and never stored; do not keep it anywhere but in the page's memory.

export type InboxFolderKind = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'starred' | 'other';

/** GET /inbox/mailboxes: the person's own mailboxes and the common mailbox (nothing else). `canManage`: read/unread, flag and archive are available (a personal mailbox connected with the manage tier). */
export interface InboxMailbox { id: string; kind: 'personal' | 'common'; provider: 'google' | 'microsoft' | 'imap'; address: string; status: string; tier: 'read' | 'manage'; canManage: boolean }

/** GET /inbox/:mailboxId/folders. `unread` is the mailbox's own count. */
export interface InboxFolder { id: string; name: string; kind: InboxFolderKind; unread: number; total: number }

export interface InboxAddress { name: string | null; address: string }

/** One row of GET /inbox/:mailboxId/messages?folder&cursor&q&limit (newest first, the mailbox's own order). */
export interface InboxMessageSummary {
  id: string; threadId: string | null; folderId: string | null; subject: string; from: InboxAddress | null; preview: string;
  receivedAt: string | null; hasAttachments: boolean; read: boolean; flagged: boolean;
}
export interface InboxPage { items: InboxMessageSummary[]; nextCursor: string | null }

export interface InboxAttachmentInfo { id: string; name: string; type: string; size: number; inline: boolean }

/** GET .../messages/:id (add ?images=1 when the person pressed "Show images"). `html` is already sanitised; show it only in a sandboxed frame. Opening it does NOT mark it read: call markRead when the person opens it. */
export interface InboxMessage extends InboxMessageSummary {
  to: InboxAddress[]; cc: InboxAddress[]; messageIdHeader: string | null; html: string | null; text: string;
  remoteImagesBlocked: number; imagesShown: boolean; attachments: InboxAttachmentInfo[];
}

/** GET .../threads/:tid: the conversation, oldest first. */
export interface InboxConversation { id: string; messages: InboxMessage[]; truncated: boolean }

/** The explicit changes: POST /inbox/:mailboxId/messages/:id/{read|unread|flag|unflag|archive} (CSRF token as for every change). 409 `read_only` when the mailbox is connected read-only. */
export type InboxChange = 'read' | 'unread' | 'flag' | 'unflag' | 'archive';

/** The attachment: GET .../messages/:id/attachments/:aid (a download; add ?view=1 to show a picture or PDF inline). */
export const inboxAttachmentUrl = (mailboxId: string, messageId: string, attachmentId: string, view = false): string =>
  `/inbox/${mailboxId}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}${view ? '?view=1' : ''}`;

// ── what the inbox screen works out from those shapes (pure, so the rules are unit tested: test/inbox.unit.test.ts) ──

/** The folder's name as the person reads it: our words for the usual ones, the provider's own name for any other. */
export const FOLDER_WORDS: Partial<Record<InboxFolderKind, string>> = {
  inbox: uiText('Inbox'), sent: uiText('Sent'), drafts: uiText('Drafts'), archive: uiText('Archive'), junk: uiText('Junk'), trash: uiText('Trash'), starred: uiText('Starred'),
};

/** The sender as one line: the name when there is one, else the address. The address itself goes in the hover text. */
export const senderName = (a: InboxAddress | null): string => (a ? a.name?.trim() || a.address : '');

/**
 * THE READ-STATE RULE, on the web side (decision 31). A message is marked read by an explicit call, once, and only when ALL of these hold: the person opened it themselves (a click or Enter on
 * it, or expanding it in the conversation: never the page loading, a hover, a list refresh or the keyboard focus passing over it), its body has actually been shown, it is still unread, it was
 * not already marked in this visit, and the mailbox is one the person may change (a personal mailbox connected with the manage tier; never the common mailbox).
 */
export function shouldMarkRead(o: { openedByPerson: boolean; bodyShown: boolean; unread: boolean; alreadyMarked: boolean; canManage: boolean }): boolean {
  return o.openedByPerson && o.bodyShown && o.unread && !o.alreadyMarked && o.canManage;
}

/** An attachment the browser may show: a picture or a PDF (the server judges by the bytes again before it lets one be shown inline). */
export const viewableKind = (a: { name: string; type: string }): 'image' | 'pdf' | null => {
  if (/^image\/(png|jpe?g|gif|webp)$/i.test(a.type) || /\.(png|jpe?g|gif|webp)$/i.test(a.name)) return 'image';
  if (/^application\/pdf$/i.test(a.type) || /\.pdf$/i.test(a.name)) return 'pdf';
  return null;
};

/** A meeting invitation arrives as a mail with a calendar part (decision 35: shown as a mail, never a calendar). */
export const isInvitation = (m: Pick<InboxMessage, 'attachments'>): boolean => m.attachments.some((a) => /^text\/calendar$|^application\/ics$/i.test(a.type) || /\.ics$/i.test(a.name));

export function fileSize(bytes: number, lang: 'en' | 'ar'): string {
  const n = (v: number) => new Intl.NumberFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { maximumFractionDigits: 1 }).format(v);
  return bytes < 1024 ? `${n(bytes)} B` : bytes < 1024 * 1024 ? `${n(bytes / 1024)} KB` : `${n(bytes / 1024 / 1024)} MB`;
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const BLOCKS = /<(p|div|li|td|th|h[1-6]|blockquote|pre|ul|ol|table)(?=[\s>/])(?![^>]*\sdir=)/gi;

/**
 * The page the message body is shown in, for a sandboxed frame (srcdoc). The body is already sanitised by the server; this is the second wall: the frame has no scripts (no allow-scripts) and its own
 * policy loads nothing but the mail's own pictures (data:), plus https pictures only when the person pressed "Show images". Every block gets dir="auto", so each paragraph runs in its OWN
 * direction (an Arabic mail reads right to left, an English one left to right, whatever language the screen is in).
 */
export function frameDoc(m: { html: string | null; text: string }, o: { imagesShown: boolean }): string {
  const csp = `default-src 'none'; img-src data:${o.imagesShown ? ' https:' : ''}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`;
  const css = 'html,body{margin:0;padding:0}body{font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:#16242C;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}'
    + 'p,div,li,td,th,h1,h2,h3,h4,h5,h6,blockquote,pre{unicode-bidi:plaintext}a{color:#0B6B73}pre{white-space:pre-wrap;font:inherit;margin:0}blockquote{margin-inline:0;padding-inline-start:12px;border-inline-start:3px solid #DDE2E0}'
    + 'p.t{margin:0 0 .8em;white-space:pre-wrap}';
  const body = m.html !== null && m.html !== ''
    ? m.html.replace(BLOCKS, '<$1 dir="auto"')
    : m.text.split(/\n{2,}/).map((p) => `<p class="t" dir="auto">${escapeHtml(p)}</p>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>${css}</style></head><body dir="auto">${body}</body></html>`;
}

/** What the page says under the list when a later page exists. */
export const mergePage = (have: InboxMessageSummary[], next: InboxMessageSummary[]): InboxMessageSummary[] => {
  const seen = new Set(have.map((m) => m.id));
  return [...have, ...next.filter((m) => !seen.has(m.id))];
};

/** The time in a mail list: the clock time for today, else the day and month; always in the company's zone. */
export function listWhen(iso: string | null, lang: 'en' | 'ar', zone: string, now: Date = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const loc = lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB';
  const day = (x: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(x);
  return day(d) === day(now)
    ? new Intl.DateTimeFormat(loc, { timeStyle: 'short', timeZone: zone }).format(d)
    : new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', timeZone: zone }).format(d);
}
