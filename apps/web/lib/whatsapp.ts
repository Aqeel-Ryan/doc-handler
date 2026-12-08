import { uiText } from './tr';

// The WhatsApp customer line as the inbox shows it (round 4.3; decisions 27, 30, 33, 67 to 69). The shapes of apps/api/src/modules/inbox/chats.controller.ts, and the pure rules the screen uses
// (unit tested: test/whatsapp.unit.test.ts). Chat text lives in the page's memory only, like mail.

export interface ChatRow {
  key: string; partyId: string; rfq: { id: string; reference: string; status: string } | null;
  name: string; customer: string | null; preview: string; lastKind: string; lastDirection: 'in' | 'out'; at: string; messages: number;
  possible: boolean; dismissed: { by: string; at: string; canUndo: boolean } | null; stopped: boolean;
}
export interface ChatsAnswer { enabled: boolean; items: ChatRow[] }
export interface ChatMessage {
  id: string; direction: 'in' | 'out'; kind: string; text: string | null; at: string; status: string; error: string | null; sentBy: string | null; template: string | null; buttonTitle: string | null;
  media: { id: string | null; status: string; kind: 'image' | 'pdf' | 'audio' | 'file' | string; size: number | null; reason: string | null } | null; revoked: boolean; edited: boolean; answer: 'accept' | 'ask' | null;
}
export type Refusal = 'line_off' | 'window_closed' | 'stopped' | 'no_opt_in' | 'template_not_approved' | 'template_held' | 'templates_off';
export interface ChatView {
  party: { id: string; name: string; number: string | null; profileName: string | null; contact: { id: string; name: string | null; customer: string | null } | null };
  rfq: { id: string; reference: string; status: string; assigneeId: string | null } | null;
  window: { open: boolean; closesAt: string | null; hoursLeft: number; minutesLeft: number };
  stopped: { at: string; unsure: boolean } | null; wroteAfterStop: boolean;
  optIn: { source: string; at: string; textVersion: string | null } | null; optInStands: boolean;
  possible: boolean; dismissed: ChatRow['dismissed'];
  messages: ChatMessage[];
  reply: { allowed: boolean; refusal: Refusal | null; refusalText: string | null };
  needDetails: { allowed: boolean; refusal: Refusal | null; refusalText: string | null; words: string } | null;
  canAct: boolean; contactSuggestions: Array<{ id: string; name: string | null; customer: string }>;
  /** May this person press "Read" on a photo or a document (the rights of "Read an image"). */
  canRead: boolean;
  /** Round 5.0 (decision 42): the RFQ's party has a sanctions match nobody cleared: the names, shown as the same line as a mail reply. It never blocks the reply. */
  notices?: { openMatch: string[] };
}

/** The line of the reply box (the owner's order: "The reply box shows the 24-hour window"). */
export function windowLine(w: ChatView['window']): { text: string; vars?: Record<string, number> } {
  if (!w.open) return { text: uiText('Window closed: only an approved template can be sent') };
  if (w.hoursLeft >= 1) return { text: uiText('Window open for {n|hour}'), vars: { n: w.hoursLeft } };
  return { text: uiText('Window open for {n} more minutes'), vars: { n: Math.max(1, w.minutesLeft) } };
}

/** Why nothing can be sent now, in words (the server's codes). */
export const REFUSAL_WORDS: Record<Refusal, string> = {
  line_off: uiText('The WhatsApp customer line is switched off.'),
  window_closed: uiText('The customer last wrote more than 24 hours ago, so only an approved template can be sent now.'),
  stopped: uiText('The customer asked to stop WhatsApp messages. You can answer only if they write again.'),
  no_opt_in: uiText('No opt-in is recorded for this number, so no template can be sent.'),
  template_not_approved: uiText('This template is not approved by Meta yet.'),
  template_held: uiText('Meta re-classified, paused or rated this template low, so it is not sent until the Admin looks at it.'),
  templates_off: uiText('Templates are switched off on this line until the Admin looks at it.'),
};

/** A file the customer sent (the owner's ruling, 8 Dec 2026: kept sealed for the retention days, malware-scanned, shown in the chat). Its address in the API; `view` shows it inline (a picture, a PDF, a voice note). */
export const mediaUrl = (id: string, view: boolean): string => `/api/proxy/inbox/whatsapp/media/${encodeURIComponent(id)}${view ? '?view=1' : ''}`;
/** Why a file is not shown, by its state (the server's codes). A file the malware scan refused is never shown or read. */
export const MEDIA_STATUS_WORDS: Record<string, string> = {
  pending: uiText('The file is being checked for malware…'),
  refused_malware: uiText('The malware scan refused this file, so it is not shown.'),
  scan_failed: uiText('The file could not be checked for malware, so it is not shown.'),
  too_large: uiText('The file is too large to keep: ask the customer to send it by email.'),
  fetch_failed: uiText('The file could not be downloaded from WhatsApp.'),
  not_stored: uiText('File storage was not available, so the file was not kept.'),
  deleted: uiText('The file was deleted.'),
};
/** What the message carried, when the file has no picture or player to show. */
export function mediaWords(kind: string): string {
  switch (kind) {
    case 'voice': case 'audio': return uiText('Voice note');
    case 'image': return uiText('Photo');
    case 'video': return uiText('Video');
    case 'sticker': return uiText('Sticker');
    default: return uiText('Document');
  }
}

/** How a person may record the customer's opt-in (WHATSAPP-INBOX 13). */
export const OPT_IN_WORDS: Record<string, string> = {
  in_writing: uiText('In writing'), website: uiText('On the website'), by_phone: uiText('By phone'), in_person: uiText('In person'), company_form: uiText('On the company’s form'),
};

/**
 * The chat rows that belong in the loaded part of the mail list, newest first (decision 30: one list, in time order). A chat newer than the OLDEST mail loaded sits among the mail by its time; older chats wait
 * until older mail is loaded (or the list has no more pages). Returns, for each mail index, the chats that go just before it, and the ones that go after the last mail.
 */
export function placeChats<M extends { receivedAt: string | null }>(mails: readonly M[], chats: readonly ChatRow[], hasMore: boolean): { before: Map<number, ChatRow[]>; after: ChatRow[] } {
  const before = new Map<number, ChatRow[]>();
  const after: ChatRow[] = [];
  const sorted = [...chats].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const oldest = mails.length ? mails[mails.length - 1]!.receivedAt : null;
  for (const c of sorted) {
    const i = mails.findIndex((m) => !m.receivedAt || m.receivedAt <= c.at);
    if (i >= 0) { const l = before.get(i) ?? []; l.push(c); before.set(i, l); }
    else if (!hasMore || !oldest) after.push(c);
  }
  return { before, after };
}
