import type { ComposeTitle } from '@/components/features/inbox/ComposeEditor';

/**
 * A mail or a draft in its own browser window (decision 59), the order of a conversation, and "Download all". Pure helpers (test/mail-window.unit.test.ts) plus two small browser calls.
 *
 *  - The windows' addresses carry only the mailbox's id and the provider's own id of the draft or mail: never a subject, an address or a word of the mail (decision 13).
 *  - The order of a conversation is a layout preference of this browser (localStorage), not mail data: oldest first (the newest at the bottom) unless the person chose otherwise.
 *  - A pop-out window tells the inbox that opened it what happened (a mail it marked read, a draft it sent or kept) by postMessage, to the same origin only; the inbox may listen or not.
 */

export const POPOUT_FEATURES = 'popup,width=1000,height=840';

const TITLES: readonly ComposeTitle[] = ['new', 'reply', 'replyAll', 'forward', 'draft'];
export const composeWindowUrl = (o: { mailboxId: string; draftId: string; title: ComposeTitle; fromCommon: boolean }): string =>
  `/inbox/compose?${new URLSearchParams({ mb: o.mailboxId, draft: o.draftId, as: o.title, ...(o.fromCommon ? { common: '1' } : {}) })}`;
export const readWindowUrl = (mailboxId: string, messageId: string): string => `/inbox/read?${new URLSearchParams({ mb: mailboxId, id: messageId })}`;
/** The title a compose window was asked for (anything else is a plain "Draft"). */
export const composeTitleOf = (v: string | undefined | null): ComposeTitle => (TITLES as readonly string[]).includes(v ?? '') ? (v as ComposeTitle) : 'draft';

/** Opens a mail in a window of its own (the person's click or Shift+Enter). Opening it there is opening the mail: the window marks it read as the reading pane would (decision 31). */
export function openReadWindow(mailboxId: string, messageId: string): Window | null {
  return window.open(readWindowUrl(mailboxId, messageId), '_blank', POPOUT_FEATURES);
}

/** "Download all": every file of a received mail in one zip (GET .../attachments.zip, scanned like a single download). Offered from two files up. */
export const attachmentsZipUrl = (mailboxId: string, messageId: string): string => `/inbox/${mailboxId}/messages/${encodeURIComponent(messageId)}/attachments.zip`;
export const offerDownloadAll = (attachments: Array<{ inline: boolean }>): boolean => attachments.filter((a) => !a.inline).length >= 2;

/** What a pop-out window tells the inbox that opened it. */
export type PopOutNotice =
  | { source: 'marsa-inbox'; kind: 'read'; mailboxId: string; messageId: string }
  | { source: 'marsa-inbox'; kind: 'compose_closed'; mailboxId: string; how: 'sent' | 'kept' | 'discarded' | 'drafts' };
export const isPopOutNotice = (x: unknown): x is PopOutNotice =>
  !!x && typeof x === 'object' && (x as { source?: unknown }).source === 'marsa-inbox' && ((x as { kind?: unknown }).kind === 'read' || (x as { kind?: unknown }).kind === 'compose_closed');
export function tellOpener(n: PopOutNotice): void {
  try { if (window.opener && window.opener !== window) (window.opener as Window).postMessage(n, window.location.origin); } catch { /* the opener went away: nothing to tell */ }
}

/** Whether this page was opened (a link, a new window) rather than reloaded or reached by Back: only an opening is the person opening the mail (decision 31: a refresh never marks read). */
export function openedNow(entries: ReadonlyArray<{ type?: string }> | null): boolean {
  const t = entries?.[0]?.type;
  return t === undefined || t === 'navigate';
}

export type ConvoOrder = 'oldest_first' | 'newest_first';
export const CONVO_ORDER_KEY = 'marsa.inbox.convoOrder';
export const readConvoOrder = (store: Pick<Storage, 'getItem'> | null): ConvoOrder => {
  try { return store?.getItem(CONVO_ORDER_KEY) === 'newest_first' ? 'newest_first' : 'oldest_first'; } catch { return 'oldest_first'; }
};
export const saveConvoOrder = (store: Pick<Storage, 'setItem'> | null, o: ConvoOrder): void => { try { store?.setItem(CONVO_ORDER_KEY, o); } catch { /* storage off: the choice lasts this visit */ } };
/** This browser's choice (the ONLY storage the inbox code touches, and it holds a word of layout, never mail): read after the first paint, written when the person flips it. */
export const loadConvoOrder = (): ConvoOrder => readConvoOrder(typeof window === 'undefined' ? null : (() => { try { return window.localStorage; } catch { return null; } })());
export const keepConvoOrder = (o: ConvoOrder): void => saveConvoOrder(typeof window === 'undefined' ? null : (() => { try { return window.localStorage; } catch { return null; } })(), o);
/** The conversation comes oldest first from the server; "newest on top" shows it the other way round. Which mails are open or folded does not change. */
export const inOrder = <T,>(list: readonly T[], o: ConvoOrder): T[] => (o === 'newest_first' ? [...list].reverse() : [...list]);
