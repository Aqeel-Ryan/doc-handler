import { translate, uiText } from './tr';
import { isStep, paneHref, STEPS, TAG_WORDS, type StepKey, type Whose, type Work } from './pane';

// The shapes the inbox routes answer with (apps/api/src/modules/inbox). Types only: the inbox screen is built on top of these in the next step.
// Everything here is fetched live from the person's mail provider for one request and never stored; do not keep it anywhere but in the page's memory.

export type InboxFolderKind = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'starred' | 'other';

/** GET /inbox/mailboxes: the person's own mailboxes and the common mailbox (nothing else). `canManage`: read/unread, flag and archive are available (a personal mailbox connected with the manage tier). */
export interface InboxMailbox { id: string; kind: 'personal' | 'common'; provider: 'google' | 'microsoft' | 'imap'; address: string; status: string; tier: 'read' | 'manage'; canManage: boolean; /** Step 3c: the person's OWN connected mailbox that is still read-only (offer "Allow MARSA to manage this mailbox"). */ needsConsent?: boolean; /** Step 3c: managed and allowed to send. */ canSend?: boolean }

/** GET /inbox/:mailboxId/folders. `unread` is the mailbox's own count. */
export interface InboxFolder { id: string; name: string; kind: InboxFolderKind; unread: number; total: number; /** Round 3.1: the folder it sits in (null or absent at the top). */ parentId?: string | null; /** Round 3.1: the person's own folder (kind 'other'): it may be renamed and deleted; default folders may not. */ custom?: boolean }

export interface InboxAddress { name: string | null; address: string }

/** One row of GET /inbox/:mailboxId/messages?folder&cursor&q&limit (newest first, the mailbox's own order). */
export interface InboxMessageSummary {
  id: string; threadId: string | null; folderId: string | null; subject: string; from: InboxAddress | null; preview: string;
  receivedAt: string | null; hasAttachments: boolean; read: boolean; flagged: boolean;
  /** Microsoft 365 only: Graph's `webLink`, "Open in Outlook" (https, an Outlook or Office host). Absent for Gmail (no documented link) and IMAP (none). */
  webLink?: string | null;
  /** Step 3b. Present when the mail is in an RFQ's bunch (and the person may see that RFQ). */
  rfq?: InboxRfqMark;
  /** Step 3b. Present on a "Possible RFQ". Ordinary mail has neither `rfq` nor `possible`. */
  possible?: InboxPossibleMark;
  /** A known partner's mail that no RFQ holds (decision 41). */
  partnerReply?: { unlinked: true };
  /** The COMMON mailbox only (decision 40): a coordinator said "Not for us"; who, when, and whether the Undo is still there (12 hours). */
  dismissed?: { by: string; at: string; canUndo: boolean };
  /** On the list only. Whether "Make an RFQ from this mail" can work for this mail (the server's own check, the same one the route makes); `makeRfqWhy` is the reason when it cannot. */
  canMakeRfq?: boolean; makeRfqWhy?: 'not_in_inbox' | 'bad_id';
}
export interface InboxPage { items: InboxMessageSummary[]; nextCursor: string | null; /** Round 3.1: 'page' when the provider could not sort and the loaded page was sorted instead (the screen says so). */ sortedBy?: 'server' | 'page'; /** Round 3.1: where the search looked. */ scope?: 'folder' | 'all' }

export interface InboxAttachmentInfo { id: string; name: string; type: string; size: number; inline: boolean }

/** GET .../messages/:id (add ?images=1 when the person pressed "Show images"). `html` is already sanitised; show it only in a sandboxed frame. Opening it does NOT mark it read: call markRead when the person opens it. */
export interface InboxMessage extends InboxMessageSummary {
  to: InboxAddress[]; cc: InboxAddress[]; messageIdHeader: string | null; html: string | null; text: string;
  remoteImagesBlocked: number; imagesShown: boolean; attachments: InboxAttachmentInfo[];
}

/** GET .../threads/:tid: the conversation, oldest first. */
export interface InboxConversation { id: string; messages: InboxMessage[]; truncated: boolean }

/** The explicit changes: POST /inbox/:mailboxId/messages/:id/{read|unread|flag|unflag|archive} (CSRF token as for every change). 409 `read_only` when the mailbox is connected read-only. */
export type InboxChange = 'read' | 'unread' | 'flag' | 'unflag' | 'archive' | 'delete';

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
 * policy loads nothing but the mail's own pictures (data:), plus https pictures when the mail's answer says they are shown (a mail's pictures load when it is opened: owner ruling, 12 Dec 2026). Every block gets dir="auto", so each paragraph runs in its OWN
 * direction (an Arabic mail reads right to left, an English one left to right, whatever language the screen is in).
 */
export function frameDoc(m: { html: string | null; text: string }, o: { imagesShown: boolean }): string {
  const csp = `default-src 'none'; img-src data:${o.imagesShown ? ' https:' : ''}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`;
  const css = 'html,body{margin:0;padding:0}body{display:flow-root;font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:#16242C;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}td,th{min-width:0;overflow-wrap:anywhere}'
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


// ───────────────────────── step 3b: bunches, the panel, To do, what changed (apps/api/src/modules/inbox, packages/intake/src/inbox) ─────────────────────────
// Everything below is worked out from what the product already holds; mail text, senders and subjects always come live from the provider.

export type InboxRfqRole = 'customer' | 'partner' | 'inside' | 'sent' | 'draft';
/** On a list row: the mail belongs to this RFQ. `role`: who wrote it (the customer's side, a partner, a colleague, or us). */
/** `mails`: the true number of this RFQ's mails the product knows (not the number on the loaded page): `here` in mailboxes this person reads, `other` in other people's mailboxes. Absent: no count is shown. */
export interface InboxRfqMark { id: string; reference: string; state: string; role: InboxRfqRole; mails?: { here: number; other: number }; /** Questions to a colleague about this RFQ: waiting for a reply, and replied but not yet answered by the coordinator. */ colleague?: { waiting: number; replied: number } }
export type PossibleReason = 'unreadable' | 'inside_other' | 'inside_unverified' | 'unverified_sender' | 'ambiguous_link' | 'processing_failed' | 'other' | 'live_sign';
/** On a list row: the small "Possible RFQ" mark. `strong`: two of route, cargo figures and an ask. `probablyNot`: it reads like a bill, an offer or chat from a known sender: show it quietly. */
export interface InboxPossibleMark { reason: PossibleReason; strong: boolean; probablyNot: boolean }

/** GET /inbox/:mailboxId/changes?folder&since=<the last token>: every 60 s while the inbox is open and on window focus. The token lives in the page's memory only. Never marks anything read. */
export interface InboxChanges { token: string; newCount: number; newest: string[]; unread: number }

/** POST /inbox/:mailboxId/messages/:id/make-rfq answers {id, reference}; .../not-for-us and .../not-for-us/undo answer {ok:true}. */
export interface MadeRfq { id: string; reference: string }

export type NextKey = 'check_request' | 'review_price' | 'send_draft' | 'read_reply' | 'open';
/** ONE next step. `target.anchor` is the id of a heading on the RFQ page (/rfqs/:rfqId#anchor); '' = the top. In step 3d the two review screens replace the target. */
export interface NextStep { key: NextKey; rfqId: string; target: { section: string; anchor: string; path?: string } }

export type FieldStatus = 'from_mail' | 'typed' | 'confirmed' | 'missing';
export interface PlaceView { text: string | null; name: string | null; locode: string | null; /** ISO two letters, for the flag. */ country: string | null; known: boolean }
export interface PanelField { key: 'customer' | 'shipper' | 'consignee' | 'mode' | 'route' | 'incoterm' | 'cargo' | 'ready_date'; value: string | null; status: FieldStatus }
export type PartyRole = 'customer' | 'new' | 'partner' | 'colleague';
export type ChangeCode = 'partner_reply' | 'customer_answer' | 'customer_mail' | 'colleague_mail' | 'partner_declined' | 'approval_decided' | 'prices_compared' | 'replies_closed' | 'assigned' | 'closed';

/** GET /inbox/panel?mailbox&message (or ?rfqId): 200 for an RFQ mail, a Possible RFQ (kind 'possible'), 204 for ordinary mail (nothing is computed), 404 when the RFQ is not the person's to see. look=0: do not set "last looked". */
export interface InboxPanelRfq {
  kind: 'rfq'; rfqId: string; reference: string;
  state: { status: string; stage: string };
  route: { origin: PlaceView | null; destination: PlaceView | null; via: PlaceView | null; mode: string | null; lanes: number };
  fields: PanelField[];
  /** What the RFQ still needs (the existing readiness check): `field` names the field, `text` is English plain words. */
  missing: Array<{ field: string; text: string }>;
  waiting: {
    customerWaitingOnUs: { since: string } | null;
    usWaitingOnCustomer: { since: string } | null;
    usWaitingOnPartners: { count: number; since: string } | null;
    usWaitingOnColleague?: { count: number; since: string } | null;
  };
  next: NextStep;
  social: {
    whoIsWho: Array<{ address: string; name: string | null; role: PartyRole }>;
    /** firstLook: the person never opened it. `events`: counts by code ("2 partner replies, a customer answer"); word them in the screen's language. No figures, never about price. */
    changedSince: { since: string | null; firstLook: boolean; events: Array<{ code: ChangeCode; count: number }> };
    /** From the customer's OWN past RFQs, only with at least 3 earlier ones that agree. Email only (WhatsApp is not built). */
    habits: { earlierRfqs: number; language: { value: 'en' | 'ar' | 'both'; rfqs: number } | null; lanes: Array<{ origin: string; destination: string; rfqs: number }>; channel: 'email' };
  };
  /** Urgency and mood from the customer's own words (packages/signals). Each label comes WITH the customer's sentence; never a score, never about price. Empty (or null): show nothing. For this person only. */
  mood: InboxMood[] | null;
}
export type MoodKind = 'urgent' | 'reminder' | 'unhappy';
export interface InboxMood { kind: MoodKind; /** English label text from the server; the screen words the kind itself, in its own language. */ label: string; sentence: string; reminderCount: number | null }
export interface InboxPanelPossible { kind: 'possible'; reason: PossibleReason; probablyNot: boolean; actions: ['make_rfq', 'not_for_us']; canMakeRfq: boolean; reasonKey?: 'not_in_inbox' | 'bad_id' }
export interface InboxPanelPartnerReply { kind: 'partner_reply'; actions: ['link_rfq', 'not_for_us']; canLink: boolean; rfqs: Array<{ id: string; reference: string; customer: string | null; asked: boolean }> }
export type InboxPanel = InboxPanelRfq | InboxPanelPossible | InboxPanelPartnerReply;

/** GET /inbox/bunch/:rfqId (look=0 does not set "last looked"): the merged conversation, oldest first, live from the provider. */
export type InboxBunchItem =
  | { kind: 'mail'; ref: string; role: InboxRfqRole; direction: 'in' | 'out'; receivedAt: string | null; mailboxId: string; message: InboxMessage }
  /** A mail of this RFQ in a mailbox this person may not read: NO sender, subject or text. Say "a mail in {mailboxOwner}'s mailbox is part of this RFQ". */
  | { kind: 'other_mailbox'; ref: string; role: InboxRfqRole; direction: 'in' | 'out'; receivedAt: string | null; mailboxId: string; mailboxOwner: string | null }
  /** The mailbox no longer has it (moved or deleted). */
  | { kind: 'gone'; ref: string; role: InboxRfqRole; direction: 'in' | 'out'; receivedAt: string | null; mailboxId: string };
export interface InboxBunch { rfq: { id: string; reference: string; state: string }; items: InboxBunchItem[] }


// ───────────────────────── step 3b, the screen: rows, bunches, new mail, panel words (pure, unit tested in test/inbox.unit.test.ts) ─────────────────────────

/** One row of the list: an ordinary mail, or ONE row for a whole RFQ bunch (decision 30: only RFQ mail is grouped, ordinary mail never). */
export type InboxRow =
  | { kind: 'mail'; key: string; m: InboxMessageSummary }
  | { kind: 'bunch'; key: string; rfq: InboxRfqMark; /** The newest mail of the RFQ in the loaded list: its sender, subject and preview stand for the bunch. */ latest: InboxMessageSummary; /** How many of this RFQ's mails are in the loaded list. */ count: number; unread: boolean };

/**
 * The list as rows, from the mailbox's own order (newest first). A bunch row stands where the RFQ's NEWEST mail stands, so bunch rows and ordinary rows interleave by time and ordinary mail
 * keeps exactly the order the mailbox gave it. `possibleOnly`: the "Possible RFQs" filter: includes linked RFQs and mail with a Possible RFQ mark.
 */
export function buildRows(items: InboxMessageSummary[], o: { possibleOnly?: boolean } = {}): InboxRow[] {
  const out: InboxRow[] = [];
  const bunches = new Map<string, Extract<InboxRow, { kind: 'bunch' }>>();
  for (const m of items) {
    if (m.rfq) {
      const b = bunches.get(m.rfq.id);
      if (b) { b.count++; b.unread = b.unread || !m.read; }
      else { const row = { kind: 'bunch' as const, key: `rfq:${m.rfq.id}`, rfq: m.rfq, latest: m, count: 1, unread: !m.read }; bunches.set(m.rfq.id, row); out.push(row); }
    } else if (!o.possibleOnly || m.possible) out.push({ kind: 'mail', key: m.id, m });
  }
  return out;
}

/** New mails go on top, in the order the provider gave them, and never twice. */
export const prependNew = (have: InboxMessageSummary[], fresh: InboxMessageSummary[]): InboxMessageSummary[] => {
  const seen = new Set(have.map((m) => m.id));
  return [...fresh.filter((m) => !seen.has(m.id)), ...have];
};
/** The mails of a fresh first page that the list in view does not hold yet (the ones the change check counted). */
export const newOnes = (have: InboxMessageSummary[], page: InboxMessageSummary[], pending: InboxMessageSummary[] = []): InboxMessageSummary[] => {
  const seen = new Set([...have, ...pending].map((m) => m.id));
  return page.filter((m) => !seen.has(m.id));
};

/** Polling rules: every 60 s while the page is visible, once when the window gets focus; never when hidden; never closer than `MIN_GAP_MS` (a focus and a timer in the same breath is one call). */
export const POLL_MS = 60_000;
export const MIN_GAP_MS = 2_000;
export const mayPoll = (o: { hidden: boolean; now: number; last: number | null }): boolean => !o.hidden && (o.last === null || o.now - o.last >= MIN_GAP_MS);

/** Whole days since an instant (0 = today); never negative. */
export const daysSince = (iso: string | null | undefined, now: Date = new Date()): number => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((now.getTime() - t) / 86_400_000));
};

/** The name of a country in the screen's language (for the flag's accessible text). */
export function countryName(code: string | null | undefined, lang: 'en' | 'ar'): string {
  const c = (code ?? '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return '';
  try { return new Intl.DisplayNames(lang === 'ar' ? 'ar' : 'en', { type: 'region' }).of(c) ?? c; } catch { return c; }
}

/** A short RFQ state for a chip: the status when the RFQ is no longer open, else "Open". */
export const RFQ_STATE_WORDS: Record<string, string> = {
  open: uiText('Open'), paused: uiText('Paused'), won: uiText('Won'), lost: uiText('Lost'), expired: uiText('Expired'), cancelled: uiText('Cancelled'),
};
/** The stage of an open RFQ (the panel is more exact than the list chip). */
export const RFQ_STAGE_WORDS: Record<string, string> = {
  new: uiText('To check'), sourcing: uiText('Getting partner prices'), compare: uiText('Compare the prices'), quote: uiText('Quote the customer'), awaiting: uiText('Waiting for the customer'), closed: uiText('Closed'),
};
export const ROLE_WORDS: Record<InboxRfqRole, string> = {
  customer: uiText('Customer'), partner: uiText('Partner'), inside: uiText('Colleague'), sent: uiText('Sent by us'), draft: uiText('Draft'),
};
export const PARTY_WORDS: Record<PartyRole, string> = {
  customer: uiText('Customer'), new: uiText('New person copied in'), partner: uiText('Partner'), colleague: uiText('Colleague'),
};
export const FIELD_WORDS: Record<PanelField['key'], string> = {
  customer: uiText('Customer'), shipper: uiText('Shipper'), consignee: uiText('Consignee'), mode: uiText('Mode'), route: uiText('Route'), incoterm: uiText('Incoterm'), cargo: uiText('Cargo'), ready_date: uiText('Ready date'),
};
export const STATUS_BADGE_WORDS: Record<FieldStatus, string> = {
  from_mail: uiText('From the mail'), typed: uiText('Typed'), confirmed: uiText('Confirmed'), missing: uiText('Missing'),
};
/** Each kind of change, as a phrase that names it and carries its count ("{n|mail}" is "2 mails" / "رسالتين", the right plural in each language). */
export const CHANGE_PHRASES: Record<ChangeCode, string> = {
  partner_reply: uiText('{n|reply} from partners'), customer_answer: uiText('{n|answer} from the customer'), customer_mail: uiText('{n|mail} from the customer'), colleague_mail: uiText('{n|mail} from colleagues'),
  partner_declined: uiText('{n|reply} from partners that said no'), approval_decided: uiText('{n|decision} from your manager'), prices_compared: uiText('{n|comparison} of prices'),
  replies_closed: uiText('{n|round} of partner replies closed'), assigned: uiText('{n|assignment} of the RFQ'), closed: uiText('The RFQ was closed'),
};
/** "2 mails from the customer, 1 reply from partners": the kinds, named, with counts, from the stored event types (no model). */
export function changeLine(events: Array<{ code: ChangeCode; count: number }>, lang: 'en' | 'ar'): string {
  return events.filter((e) => e.count > 0).map((e) => translate(CHANGE_PHRASES[e.code], lang, { n: e.count })).join(lang === 'ar' ? '، ' : ', ');
}
/** Why a mail is only a "Possible RFQ", in plain words (from the rule's code). */
/** The one line shown in place of the two buttons when they cannot work for this mail (never an action that would answer an error). */
export const CANNOT_MAKE_WORDS: Record<'not_in_inbox' | 'bad_id', string> = {
  not_in_inbox: uiText('This mail is not in the Inbox folder, so an RFQ cannot be made from it here. Use the New RFQ form.'),
  bad_id: uiText('An RFQ cannot be made from this mail here. Use the New RFQ form.'),
};
export const POSSIBLE_WORDS: Record<PossibleReason, string> = {
  live_sign: uiText('The subject or the sender looks like a request for a shipment, but nothing has been read from it yet.'),
  unreadable: uiText('It could not be read as an enquiry, but it may be one.'),
  inside_other: uiText('A colleague sent this and it is not a forward or a request we could read.'),
  inside_unverified: uiText('It says it is from a colleague, but the sender could not be verified, so it was not read.'),
  unverified_sender: uiText('The sender could not be verified, so nothing was done with it.'),
  ambiguous_link: uiText('It could belong to more than one RFQ.'),
  processing_failed: uiText('Reading it failed, so a person has to look.'),
  other: uiText('It needs a person to decide.'),
};
/** The label of a mood chip. A reminder says its number when the server could verify it. */
export function moodWords(kind: MoodKind, n: number | null): string {
  if (kind === 'urgent') return uiText('Urgent');
  if (kind === 'unhappy') return uiText('Unhappy');
  return n === 1 ? uiText('Reminder') : n === 2 ? uiText('Second reminder') : n === 3 ? uiText('Third reminder') : uiText('Reminder');
}

// ───────────────────────── round 3.1: Outlook parity (decision 59): the list's filter, sort and search, multi-select, the keyboard, the layout, folders (pure, unit tested in test/inbox.unit.test.ts) ─────────────────────────
// Decision 31 holds for everything below: selecting, moving the keyboard focus, filtering, sorting, searching and moving mail never mark anything read. Only the body being shown (shouldMarkRead) or
// the person's own Mark read / Q / Ctrl+Q does.

export type ListFilter = 'all' | 'unread' | 'flagged' | 'to_me' | 'has_files';
export type SortKey = 'date' | 'from' | 'subject' | 'size';
export type SortDir = 'desc' | 'asc';
export const LIST_FILTERS: readonly ListFilter[] = ['all', 'unread', 'flagged', 'to_me', 'has_files'];
export const SORT_KEYS: readonly SortKey[] = ['date', 'from', 'subject', 'size'];
export const FILTER_WORDS: Record<ListFilter, string> = { all: uiText('All'), unread: uiText('Unread'), flagged: uiText('Flagged'), to_me: uiText('To me'), has_files: uiText('Has files') };
export const SORT_WORDS: Record<SortKey, string> = { date: uiText('Date'), from: uiText('From'), subject: uiText('Subject'), size: uiText('Size') };

/** The search filters panel (Outlook's search options): every field optional; `scope` is this folder or all folders. Dates are YYYY-MM-DD. */
export interface SearchFilters { from: string; to: string; subject: string; hasFiles: boolean; after: string; before: string; scope: 'folder' | 'all' }
export const NO_SEARCH_FILTERS: SearchFilters = { from: '', to: '', subject: '', hasFiles: false, after: '', before: '', scope: 'folder' };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A search is on when there are words or any filter of the panel is set (all folders alone is not a search). */
export const isSearching = (q: string, f: SearchFilters): boolean => !!q.trim() || !!f.from.trim() || !!f.to.trim() || !!f.subject.trim() || f.hasFiles || DAY.test(f.after) || DAY.test(f.before);

/** The query of GET /inbox/:mb/messages: only what differs from the defaults is sent (date, newest first, all mail, this folder). */
export function listQuery(o: { folder: string; q?: string; filter?: ListFilter; sort?: SortKey; dir?: SortDir; search?: SearchFilters; cursor?: string | null }): URLSearchParams {
  const qs = new URLSearchParams({ folder: o.folder });
  const q = (o.q ?? '').trim();
  if (q) qs.set('q', q);
  if (o.filter && o.filter !== 'all') qs.set('filter', o.filter);
  if (o.sort && o.sort !== 'date') qs.set('sort', o.sort);
  if (o.dir && o.dir !== 'desc') qs.set('dir', o.dir);
  const f = o.search;
  if (f) {
    if (f.from.trim()) qs.set('from', f.from.trim());
    if (f.to.trim()) qs.set('to', f.to.trim());
    if (f.subject.trim()) qs.set('subject', f.subject.trim());
    if (f.hasFiles) qs.set('has_files', '1');
    if (DAY.test(f.after)) qs.set('after', f.after);
    if (DAY.test(f.before)) qs.set('before', f.before);
    if (f.scope === 'all' && isSearching(q, f)) qs.set('scope', 'all');
  }
  if (o.cursor) qs.set('cursor', o.cursor);
  return qs;
}
/** New mail may be put on top only when the list is in the mailbox's own order (date, newest first). */
export const newestFirst = (sort: SortKey, dir: SortDir): boolean => sort === 'date' && dir === 'desc';

/** The person's own mail actions (POST /inbox/:mb/bulk). `move` needs a folder. Each id is done separately on the server: one failure does not stop the rest. */
export type MailAction = 'read' | 'unread' | 'flag' | 'unflag' | 'archive' | 'delete' | 'move';
/** `newId`: the mail's id after the move when the provider gives it a new one (IMAP, Microsoft 365); Undo must move THAT id back. */
export interface BulkResult { id: string; ok: boolean; from?: string; to?: string; newId?: string | null; error?: string }
export const BULK_MAX = 100;
export const chunk = <X>(xs: readonly X[], n = BULK_MAX): X[][] => { const out: X[][] = []; for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n)); return out; };
/** Archive, delete and move take the mail out of the list (and offer Undo); the others change a mark in place. */
export const removesFromList = (a: MailAction): boolean => a === 'archive' || a === 'delete' || a === 'move';
/** What a successful mark changes on the row. */
export const patchFor = (a: MailAction): Partial<InboxMessageSummary> | null =>
  a === 'read' ? { read: true } : a === 'unread' ? { read: false } : a === 'flag' ? { flagged: true } : a === 'unflag' ? { flagged: false } : null;
/** Undo puts each mail back where it came from: the moved ids (the NEW id when the move gave the mail one) grouped by the folder the answer said they left. */
/** `from` is where the mail is NOW (the move's `to`): sent with the undo move so a label provider (Gmail) takes that label off instead of leaving the mail under both. */
export function undoGroups(results: readonly BulkResult[]): Array<{ folderId: string; from: string | null; ids: string[] }> {
  const by = new Map<string, { folderId: string; from: string | null; ids: string[] }>();
  for (const r of results) {
    if (!r.ok || !r.from) continue;
    const key = JSON.stringify([r.from, r.to ?? null]);
    (by.get(key) ?? by.set(key, { folderId: r.from, from: r.to ?? null, ids: [] }).get(key)!).ids.push(r.newId ?? r.id);
  }
  return [...by.values()];
}

// ── selection: `checked` is the multi-selection (row keys); the "current" row is the one the keyboard is on. Nothing here opens a mail. ──
/** The keys from a to b, both included, in list order (Shift+click, Shift+arrows). */
export function rangeKeys(keys: readonly string[], a: string, b: string): string[] {
  const i = keys.indexOf(a), j = keys.indexOf(b);
  if (i < 0 || j < 0) return j >= 0 ? [b] : [];
  return keys.slice(Math.min(i, j), Math.max(i, j) + 1);
}
/** Ctrl/Cmd+click: the row goes in or out; the first Ctrl+click keeps the current row in the selection (as Outlook does). */
export function toggleKey(checked: ReadonlySet<string>, key: string, current: string | null): Set<string> {
  const next = new Set(checked);
  if (next.size === 0 && current && current !== key) next.add(current);
  if (next.has(key)) next.delete(key); else next.add(key);
  return next;
}
/** Shift+Up / Shift+Down: from the anchor to the new current row. */
export function extendTo(keys: readonly string[], anchor: string | null, to: string): Set<string> { return new Set(rangeKeys(keys, anchor ?? to, to)); }
/** After mail leaves the list: the row that takes the place of the first one removed (the next, else the one before), or null when the list is empty. It is focused, never opened (decision 31). */
export function nextAfterRemoval(keys: readonly string[], removed: ReadonlySet<string>, current: string | null): string | null {
  const left = keys.filter((k) => !removed.has(k));
  if (!left.length) return null;
  if (current && !removed.has(current)) return current;
  const first = keys.findIndex((k) => removed.has(k) || k === current);
  for (let i = Math.max(0, first); i < keys.length; i++) if (!removed.has(keys[i]!)) return keys[i]!;
  return left[left.length - 1]!;
}
/** The mail ids behind rows: one id for a mail row, every loaded mail of the RFQ for a bunch row. */
export function idsOfRows(rows: readonly InboxRow[], keys: ReadonlySet<string>, items: readonly InboxMessageSummary[]): string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (!keys.has(r.key)) continue;
    if (r.kind === 'mail') out.push(r.m.id);
    else for (const m of items) if (m.rfq?.id === r.rfq.id) out.push(m.id);
  }
  return [...new Set(out)];
}

// ── the keyboard: the Outlook set (decision 59). Active only when the focus is not in a text field or the editor, and off when the person turns shortcuts off. ──
export type ShortcutId =
  | 'new' | 'reply' | 'replyAll' | 'forward' | 'archive' | 'delete' | 'read' | 'unread' | 'flag' | 'search' | 'escape' | 'help'
  | 'next' | 'prev' | 'extendNext' | 'extendPrev' | 'first' | 'last' | 'open' | 'popout' | 'menu';
export interface KeyLike { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }
/** Keys that only move along the list (never open, never mark): they work with shortcuts off too, except j and k. */
export const MOVES: ReadonlySet<ShortcutId> = new Set(['next', 'prev', 'extendNext', 'extendPrev', 'first', 'last', 'open', 'popout', 'menu']);
/**
 * The action of a key press, or null. `on`: the shortcuts are on (the View menu). Ctrl combinations use Ctrl only (Cmd stays with the browser on a Mac). Letters are read from `code` when there is one,
 * so Alt+Q works on a Mac (where Alt changes the letter) and in Arabic.
 */
export function shortcutOf(e: KeyLike, on: boolean): ShortcutId | null {
  const letter = e.code && /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.length === 1 ? e.key.toLowerCase() : '';
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  // moving along the list
  if (e.key === 'ArrowDown' && !e.ctrlKey && !e.metaKey && !e.altKey) return e.shiftKey ? 'extendNext' : 'next';
  if (e.key === 'ArrowUp' && !e.ctrlKey && !e.metaKey && !e.altKey) return e.shiftKey ? 'extendPrev' : 'prev';
  if (e.key === 'Home' && !e.shiftKey && !e.altKey && !e.metaKey) return 'first';
  if (e.key === 'End' && !e.shiftKey && !e.altKey && !e.metaKey) return 'last';
  if (e.key === 'Enter' && plain) return e.shiftKey ? 'popout' : 'open';
  if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey)) return 'menu';
  if (e.key === 'Escape') return 'escape';
  if (!on) return null;
  if (plain && !e.shiftKey && (letter === 'j')) return 'next';
  if (plain && !e.shiftKey && (letter === 'k')) return 'prev';
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && letter === 'q') return 'search';
  if (plain && e.shiftKey && (e.key === '?' || (e.code === 'Slash'))) return 'help';
  if (e.key === 'Delete' && plain && !e.shiftKey) return 'delete';
  if (e.key === 'Insert' && plain && !e.shiftKey) return 'flag';
  const ctrlOnly = e.ctrlKey && !e.metaKey && !e.altKey;
  if (!(plain || ctrlOnly)) return null;
  if (letter === 'r') return e.shiftKey ? 'replyAll' : 'reply';
  if (letter === 'f' && e.shiftKey) return 'forward';
  if (e.shiftKey) return null;
  if (letter === 'q') return 'read';
  if (letter === 'u') return 'unread';
  if (plain && letter === 'n') return 'new';
  if (plain && letter === 'e') return 'archive';
  return null;
}
/** A key goes to the field when the focus is in one: an input, a text area, a select, the editor (contenteditable) or anything inside the compose pane. */
export function typingIn(el: { tagName?: string; isContentEditable?: boolean; type?: string; closest?: (sel: string) => unknown } | null | undefined): boolean {
  if (!el) return false;
  const tag = (el.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
  if (tag === 'INPUT') return !['checkbox', 'radio', 'button', 'submit', 'reset'].includes((el.type ?? 'text').toLowerCase());
  return !!el.closest?.('[contenteditable="true"], .compose, [role="dialog"], [role="alertdialog"]');
}
/** The shortcuts dialog (Shift+?): what each key does. */
export const SHORTCUT_LIST: ReadonlyArray<{ keys: string; what: string }> = [
  { keys: 'N', what: uiText('New mail') },
  { keys: 'R / Ctrl+R', what: uiText('Reply') },
  { keys: 'Shift+R / Ctrl+Shift+R', what: uiText('Reply all') },
  { keys: 'Shift+F / Ctrl+Shift+F', what: uiText('Forward') },
  { keys: 'E', what: uiText('Archive') },
  { keys: 'Delete', what: uiText('Delete') },
  { keys: 'Q / Ctrl+Q', what: uiText('Mark as read') },
  { keys: 'U / Ctrl+U', what: uiText('Mark unread') },
  { keys: 'Insert', what: uiText('Flag or unflag') },
  { keys: 'Alt+Q', what: uiText('Search') },
  { keys: 'Esc', what: uiText('Leave the search or close a menu') },
  { keys: '↑ / ↓, J / K', what: uiText('Move along the list (opens nothing)') },
  { keys: 'Shift+↑ / Shift+↓', what: uiText('Extend the selection') },
  { keys: 'Home / End', what: uiText('First or last mail') },
  { keys: 'Enter', what: uiText('Open the mail') },
  { keys: 'Shift+Enter', what: uiText('Open the mail in a new window') },
  { keys: 'Shift+F10', what: uiText('The menu of the mail') },
  { keys: 'Shift+?', what: uiText('This list') },
];
/** Combinations the browser keeps for itself (a page cannot take them): listed in the dialog so nobody wonders why they do nothing. */
export const BROWSER_KEEPS: readonly string[] = ['Ctrl+N', 'Ctrl+W', 'Ctrl+T', 'Ctrl+Shift+N', 'Ctrl+Tab', 'Cmd+Q', 'Cmd+W', 'Cmd+N', 'Cmd+R'];

/** Shift+Enter opens the mail in its own window: lib/mail-window.ts (openReadWindow), ids only in the address. */

// ── the layout: pane widths, the folder pane shown or hidden, the reading pane on the right or at the bottom, the density, shortcuts on or off. Kept in the browser (layout only: never mail). ──
export type Density = 'roomy' | 'cozy' | 'compact';
export type ReadingPane = 'right' | 'bottom';
export interface InboxLayout { folderW: number; listW: number; listH: number; folders: boolean; reading: ReadingPane; density: Density; shortcuts: boolean }
export const DEFAULT_LAYOUT: InboxLayout = { folderW: 210, listW: 360, listH: 320, folders: true, reading: 'right', density: 'cozy', shortcuts: true };
export const PANE_LIMITS = { folderW: [160, 400], listW: [260, 720], listH: [140, 900] } as const;
export const DENSITY_WORDS: Record<Density, string> = { roomy: uiText('Roomy'), cozy: uiText('Cozy'), compact: uiText('Compact') };
export const READING_WORDS: Record<ReadingPane, string> = { right: uiText('Right'), bottom: uiText('Bottom') };
export const clampPane = (k: keyof typeof PANE_LIMITS, px: number): number => Math.round(Math.min(PANE_LIMITS[k][1], Math.max(PANE_LIMITS[k][0], Number.isFinite(px) ? px : DEFAULT_LAYOUT[k])));
/** The stored text read back: only the known layout fields, each checked; anything else is dropped (so nothing but layout can ever be read from it). */
export function parseLayout(raw: string | null | undefined): InboxLayout {
  let o: Record<string, unknown> = {};
  try { const v = raw ? (JSON.parse(raw) as unknown) : null; if (v && typeof v === 'object' && !Array.isArray(v)) o = v as Record<string, unknown>; } catch { /* a broken value: the defaults */ }
  const num = (k: keyof typeof PANE_LIMITS) => (typeof o[k] === 'number' ? clampPane(k, o[k] as number) : DEFAULT_LAYOUT[k]);
  return {
    folderW: num('folderW'), listW: num('listW'), listH: num('listH'),
    folders: typeof o.folders === 'boolean' ? o.folders : DEFAULT_LAYOUT.folders,
    reading: o.reading === 'bottom' || o.reading === 'right' ? o.reading : DEFAULT_LAYOUT.reading,
    density: o.density === 'roomy' || o.density === 'cozy' || o.density === 'compact' ? o.density : DEFAULT_LAYOUT.density,
    shortcuts: typeof o.shortcuts === 'boolean' ? o.shortcuts : DEFAULT_LAYOUT.shortcuts,
  };
}
export const serializeLayout = (l: InboxLayout): string => JSON.stringify(parseLayout(JSON.stringify(l)));
/** A separator moved by the keyboard: 16 px a press (Home / End to the limits). In a right-to-left screen the arrows follow what the eye sees. */
export function paneStep(k: keyof typeof PANE_LIMITS, now: number, key: string, rtl: boolean): number | null {
  const sign = k === 'listH' ? (key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0) : (key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0) * (rtl ? -1 : 1);
  if (key === 'Home') return PANE_LIMITS[k][0];
  if (key === 'End') return PANE_LIMITS[k][1];
  return sign ? clampPane(k, now + sign * 16) : null;
}

// ── folders: favorites, the tree, which folders the person may change ──
/** A default folder (Inbox, Sent, …) can be neither renamed nor deleted; only the person's own folders can. */
export const ownFolder = (f: InboxFolder): boolean => f.custom === true || (f.custom === undefined && f.kind === 'other');
/**
 * Favorites are kept in the browser as tokens that hold no folder name: "kind:inbox" for a default folder, "h:<hash>" for one of the person's own (a short hash of its id, so not even a folder name is kept).
 * Default: Inbox, Sent, Deleted.
 */
export const DEFAULT_FAVORITES: readonly string[] = ['kind:inbox', 'kind:sent', 'kind:trash'];
export function shortHash(s: string): string { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); }
export const favToken = (f: InboxFolder): string => (f.kind !== 'other' && !ownFolder(f) ? `kind:${f.kind}` : `h:${shortHash(f.id)}`);
export function parseFavorites(raw: string | null | undefined): Record<string, string[]> {
  try {
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Record<string, string[]> = {};
    for (const [mb, list] of Object.entries(v as Record<string, unknown>)) if (/^[\w-]{1,64}$/.test(mb) && Array.isArray(list)) out[mb] = list.filter((t): t is string => typeof t === 'string' && /^(kind:[a-z]+|h:[0-9a-z]{1,8})$/.test(t)).slice(0, 50);
    return out;
  } catch { return {}; }
}
/** The favorite folders of a mailbox, in the order they were added. */
export const favoriteFolders = (folders: readonly InboxFolder[], tokens: readonly string[]): InboxFolder[] =>
  tokens.map((t) => folders.find((f) => favToken(f) === t)).filter((f): f is InboxFolder => !!f);
export const toggleFavorite = (tokens: readonly string[], f: InboxFolder): string[] => { const t = favToken(f); return tokens.includes(t) ? tokens.filter((x) => x !== t) : [...tokens, t]; };

/** The folders as a tree, flattened in display order: each with its depth and whether it has children; the children of a collapsed folder are left out. A folder whose parent is unknown stands at the top. */
export function folderTree(folders: readonly InboxFolder[], collapsed: ReadonlySet<string>): Array<{ f: InboxFolder; depth: number; hasKids: boolean }> {
  const ids = new Set(folders.map((f) => f.id));
  const kids = new Map<string | null, InboxFolder[]>();
  for (const f of folders) { const p = f.parentId && ids.has(f.parentId) && f.parentId !== f.id ? f.parentId : null; (kids.get(p) ?? kids.set(p, []).get(p)!).push(f); }
  const out: Array<{ f: InboxFolder; depth: number; hasKids: boolean }> = [];
  const seen = new Set<string>();
  const walk = (p: string | null, depth: number) => {
    for (const f of kids.get(p) ?? []) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      const hasKids = (kids.get(f.id) ?? []).length > 0;
      out.push({ f, depth, hasKids });
      if (hasKids && !collapsed.has(f.id)) walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}
/** A folder name the person typed: trimmed, 1 to 120 characters, no path separators. */
export const folderNameOk = (s: string): boolean => { const t = s.trim(); return t.length >= 1 && t.length <= 120 && !/[/\\]/.test(t); };

/** The right-click menu of a row (and of the selection): which items, from what is selected. Reply, Reply all and Forward are for one mail only. */
export type RowMenuItem = 'reply' | 'replyAll' | 'forward' | 'read' | 'unread' | 'flag' | 'unflag' | 'archive' | 'delete' | 'move' | 'makeRfq';
export function rowMenuItems(o: { count: number; anyUnread: boolean; anyRead: boolean; allFlagged: boolean; canManage: boolean; canMakeRfq: boolean; draft: boolean }): RowMenuItem[] {
  const out: RowMenuItem[] = [];
  if (o.count === 1 && !o.draft) out.push('reply', 'replyAll', 'forward');
  if (o.canManage) {
    if (o.anyUnread) out.push('read');
    if (o.anyRead) out.push('unread');
    out.push(o.allFlagged ? 'unflag' : 'flag', 'archive', 'delete', 'move');
  }
  if (o.count === 1 && o.canMakeRfq) out.push('makeRfq');
  return out;
}

// ───────────────────────── round 3.2: the status tag, "Needs me", smart folders, deep links (decisions 60 to 63; pure, unit tested in test/inbox.unit.test.ts) ─────────────────────────
// THE ONE SOURCE is the server's work state (GET /inbox/work, GET /inbox/rfqs): never the read state, "last looked" or the mail being opened (decision 61). The screen asks for tags when the list
// of loaded rows changes, on Refresh, on the 60 s check and when the pane read a changed work (its onWork): never because a mail was opened, read or looked at. Nothing here marks a mail read (decision 31).

// The step names, the work's shape and the tag's words are the pane's own (lib/pane.ts): one source for the pane and the list.
export { paneHref, TAG_WORDS };
export type WorkStep = StepKey;
export const WORK_STEPS: readonly WorkStep[] = STEPS;
export type WorkWhose = Whose;
/** The work of ONE RFQ for this person (GET /inbox/work, GET /inbox/rfqs): the step the pane opens on, the row's tag (whose turn and what next), and the smart folder it sits in. */
export type RfqWork = Work;
export type SmartFolder = 'needs_me' | 'waiting_partners' | 'waiting_customer' | 'won' | 'passed_on';
/** The smart folders, in the order of the folder pane. */
export const SMART_FOLDERS: readonly SmartFolder[] = ['needs_me', 'waiting_partners', 'waiting_customer'];
/** One row of GET /inbox/rfqs?folder=… (packages/intake/src/inbox/work.ts WorkRow): an RFQ, the stored subject of its thread, when it last changed, how many mails it has, the ids of its newest mail
 * this person may open (null when there is none) and its work. No mail text is in it. */
export interface SmartRfqRow {
  rfqId: string; reference: string; customer: string | null; work: RfqWork;
  subject?: string | null; since?: string | null; mails?: number;
  latestMail?: { mailboxId: string; messageId: string; threadId?: string | null; receivedAt?: string | null } | null;
  /** Round 4.3: how many WhatsApp messages the RFQ has, and whose chat it is (an RFQ that came on WhatsApp opens its chat beside the pane). */
  chats?: number; chatPartyId?: string | null;
}
/** GET /inbox/rfqs?folder&cursor: a page of RFQ rows, newest change first; `counts` the TRUE number of every smart folder (on every page). */
export interface SmartPage { items: SmartRfqRow[]; nextCursor: string | null; folder?: SmartFolder; counts?: Partial<Record<SmartFolder, number>>; total?: number; possible?: { strong: number; other: number } }
/** An RFQ with no mail at all (a no-mail case): its pane takes the reading area alone. */
export const noMail = (x: Pick<SmartRfqRow, 'latestMail' | 'mails'>): boolean => !x.latestMail && !x.mails;
/** Opens the requested smart folder when it is available in Inbox. */
export const parseSmartFolder = (v: string | string[] | null | undefined): SmartFolder | null => {
  const s = (Array.isArray(v) ? v[0] : v) ?? '';
  return (SMART_FOLDERS as readonly string[]).includes(s) ? (s as SmartFolder) : null;
};

export const SMART_WORDS: Record<SmartFolder, string> = {
  needs_me: uiText('Needs me'), waiting_partners: uiText('Waiting on partners'), waiting_customer: uiText('Waiting on customer'), won: uiText('Won'), passed_on: uiText('Passed on by me'),
};

/** A code the screen does not know yet still says whose turn it is. */
export const WHOSE_WORDS: Record<WorkWhose, string> = {
  you: uiText('Needs you'), partners: uiText('Waiting on partners'), customer: uiText('Waiting on customer'), colleague: uiText('Waiting on a colleague'), manager: uiText('Waiting on your manager'),
  nobody: uiText('Closed'), done: uiText('Won'),
};
export type TagTone = 'need' | 'wait' | 'done' | 'quiet';
/** How a tag looks: "Needs you" is the strong one (its own colour, an icon AND the words); waiting is calm; won is green; closed is quiet. */
export const tagTone = (whose: WorkWhose): TagTone => (whose === 'you' ? 'need' : whose === 'done' ? 'done' : whose === 'nobody' ? 'quiet' : 'wait');

/** The tag as the person reads it, in the screen's language. A {date} param is shown as a date in the company's zone. */
export function tagText(work: Pick<RfqWork, 'tag'>, lang: 'en' | 'ar', zone: string): string {
  const { code, whose } = work.tag;
  const params = work.tag.params ?? {};
  let words = TAG_WORDS[code];
  if (code === 'waiting_partners' && (params.replied === undefined || params.asked === undefined)) words = uiText('Waiting on partners');
  if (code === 'quotation_lapsing' && !params.date) words = uiText('Needs you: the quotation lapses soon');
  if (!words) return translate(WHOSE_WORDS[whose] ?? WHOSE_WORDS.nobody, lang);
  const vars: Record<string, string | number> = { ...params };
  if (typeof params.date === 'string') {
    const d = new Date(params.date);
    if (!Number.isNaN(d.getTime())) vars.date = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', timeZone: zone }).format(d);
  }
  return translate(words, lang, vars);
}

/** The smart folder an RFQ's work belongs in (the server's own folder; "Needs you" is always Needs me). */
export const smartFolderOf = (w: RfqWork): SmartFolder | null => (w.needsMe || w.tag.whose === 'you' ? 'needs_me' : w.folder === 'other' ? null : w.folder);

/** GET /inbox/rfqs?folder=…&cursor=… */
export function rfqsQuery(folder: SmartFolder, cursor?: string | null): URLSearchParams {
  const qs = new URLSearchParams({ folder });
  if (cursor) qs.set('cursor', cursor);
  return qs;
}
/** The next page goes below, no RFQ twice. */
export const mergeSmart = (have: SmartRfqRow[], next: SmartRfqRow[]): SmartRfqRow[] => {
  const seen = new Set(have.map((r) => r.rfqId));
  return [...have, ...next.filter((r) => !seen.has(r.rfqId))];
};

/** The RFQs of the loaded list whose tag is not known yet (a list refresh asks only for these; a mail being opened or marked read changes no id, so it asks nothing). */
export function missingWorkIds(items: Array<Pick<InboxMessageSummary, 'rfq'>>, have: ReadonlyMap<string, RfqWork> | ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const m of items) if (m.rfq && !have.has(m.rfq.id) && !out.includes(m.rfq.id)) out.push(m.rfq.id);
  return out;
}
/** Every RFQ of the loaded list (a refresh after the work moved asks for all of them). */
export const workIdsOf = (items: Array<Pick<InboxMessageSummary, 'rfq'>>): string[] => missingWorkIds(items, new Set());

/** GET /inbox/work?ids=a,b,c answers the work by RFQ id; accepted as `{ work: { id: Work } }`, `{ items: [{ rfqId, work }] }` or the plain map. Anything else is ignored. */
export function parseWork(body: unknown): Map<string, RfqWork> {
  const out = new Map<string, RfqWork>();
  const ok = (w: unknown): w is RfqWork => !!w && typeof w === 'object' && typeof (w as RfqWork).step === 'string' && !!(w as RfqWork).tag && typeof (w as RfqWork).tag.code === 'string';
  if (!body || typeof body !== 'object') return out;
  const b = body as { work?: unknown; items?: unknown };
  if (Array.isArray(b.items)) {
    for (const it of b.items as Array<{ rfqId?: unknown; work?: unknown }>) if (typeof it?.rfqId === 'string' && ok(it.work)) out.set(it.rfqId, it.work);
    return out;
  }
  const map = (b.work && typeof b.work === 'object' ? b.work : body) as Record<string, unknown>;
  for (const [k, w] of Object.entries(map)) if (ok(w)) out.set(k, w);
  return out;
}

/** The deep link of the pane: /inbox?rfq=<id>&step=<step> (from an alert, a notice or Aqeel). It names an RFQ and a step only: never a mail, a subject or an address. A bad id is ignored; a bad step means "the next step". */
export function parseDeepLink(p: { rfq?: string | string[] | null; step?: string | string[] | null }): { rfqId: string; step: WorkStep | null } | null {
  const one = (v: string | string[] | null | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const rfqId = one(p.rfq).trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(rfqId)) return null;
  const s = one(p.step).trim();
  return { rfqId, step: isStep(s) ? s : null };
}
