/**
 * The live mail port: what the inbox screen shows, as plain objects. Everything here is fetched from the provider for ONE request and handed to the signed-in person.
 * Nothing in this folder writes to the database, a log, a file or a cache that outlives the request (decisions 13 and 31, docs/plans/INBOX.md section 5).
 */

export type FolderKind = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'starred' | 'other';

export interface InboxFolder {
  /** Opaque, provider-specific; pass it back unchanged. */
  id: string;
  name: string;
  kind: FolderKind;
  /** The mailbox's OWN unread count for the folder (Graph unreadItemCount, Gmail messagesUnread, IMAP STATUS UNSEEN), never a count of ours. */
  unread: number;
  total: number;
}

export interface InboxAddress { name: string | null; address: string }

/**
 * The sender-side bulk-mail HEADERS of a mail (headers, not body: decision 32), read in the SAME list call the provider already answers, for the sorter only (never sent to the browser).
 * List-Unsubscribe and List-Id present; Precedence bulk, list or junk; Auto-Submitted anything but "no". Absent on a provider that cannot give them cheaply in the list call (Microsoft Graph).
 */
export interface BulkHeaders { listUnsubscribe: boolean; listId: boolean; precedenceBulk: boolean; autoSubmitted: boolean }
/** The four header names a list call asks for. */
export const BULK_HEADER_NAMES = ['List-Unsubscribe', 'List-Id', 'Precedence', 'Auto-Submitted'] as const;
/** From a header lookup (a name to its values) to the flags; `undefined` when none of them is present. */
export function bulkHeadersOf(get: (lowerName: string) => string[] | undefined): BulkHeaders | undefined {
  const has = (n: string) => (get(n) ?? []).some((v) => v.trim().length > 0);
  const b: BulkHeaders = {
    listUnsubscribe: has('list-unsubscribe'), listId: has('list-id'),
    precedenceBulk: (get('precedence') ?? []).some((v) => /^(bulk|list|junk)\b/i.test(v.trim())),
    autoSubmitted: (get('auto-submitted') ?? []).some((v) => v.trim() !== '' && !/^no\b/i.test(v.trim())),
  };
  return b.listUnsubscribe || b.listId || b.precedenceBulk || b.autoSubmitted ? b : undefined;
}

export interface InboxMessageSummary {
  /** Opaque, provider-specific message id; pass it back unchanged. */
  id: string;
  /** Graph conversationId, Gmail threadId, IMAP: the root Message-ID (from References), opaque. */
  threadId: string | null;
  folderId: string | null;
  subject: string;
  from: InboxAddress | null;
  /** One short line of the body (at most PREVIEW_CHARS), fetched live. */
  preview: string;
  receivedAt: string | null;
  hasAttachments: boolean;
  read: boolean;
  flagged: boolean;
  /**
   * Microsoft 365 only: Graph's `webLink` ("the URL to open the message in Outlook on the web", docs/records/INBOX-READ-STATE.md), kept only when it is an https URL on an Outlook or Office host.
   * Gmail documents no stable per-message link and IMAP has none, so for them this is absent. Never stored.
   */
  webLink?: string | null;
  /** The bulk-mail headers, for the sorter (see BulkHeaders). The API strips this before answering the browser. */
  bulk?: BulkHeaders;
}

export interface InboxPage { items: InboxMessageSummary[]; nextCursor: string | null }

export interface InboxAttachmentInfo { id: string; name: string; type: string; size: number; inline: boolean }

export interface InboxMessage extends InboxMessageSummary {
  to: InboxAddress[];
  cc: InboxAddress[];
  messageIdHeader: string | null;
  /** The mail's own In-Reply-To and References headers (what a reply must carry on to keep the thread). */
  inReplyTo?: string | null;
  references?: string[];
  /** Sanitised (see html.ts): no script, no remote content unless asked, inline pictures by cid already inside. null when the mail has no HTML part. */
  html: string | null;
  text: string;
  /** How many remote pictures or trackers the sanitiser held back (0 when images were asked for). */
  remoteImagesBlocked: number;
  /** True when this answer already lets remote pictures through. */
  imagesShown: boolean;
  attachments: InboxAttachmentInfo[];
}

export interface InboxConversation { id: string; messages: InboxMessage[]; truncated: boolean }

export interface InboxAttachmentBytes { name: string; type: string; bytes: Uint8Array }

/** What GET /inbox/:mailboxId/changes answers. The token is opaque, lives in the client's memory only, and is handed back on the next call. */
export interface InboxChanges {
  token: string;
  /** How many messages arrived in the folder since the token was made (the first call, with no token, answers 0). */
  newCount: number;
  /** Ids (as the list shows them) of up to 25 of them, newest first. */
  newest: string[];
  /** The folder's own unread count. */
  unread: number;
}

export interface ListOptions { cursor?: string | null; limit?: number; q?: string | null }
export interface GetOptions { showImages?: boolean }

/** Limits the port itself enforces, so no provider can hand the server something unbounded. */
export const LIMITS = {
  pageDefault: 25,
  pageMax: 50,
  previewChars: 160,
  searchChars: 100,
  /** A message larger than this is not opened here (the person opens it in their mailbox). */
  messageBytes: 25 * 1024 * 1024,
  attachmentBytes: 25 * 1024 * 1024,
  conversationMessages: 30,
  /** Inline pictures (cid) folded into the HTML: each, and all together. */
  inlineImageBytes: 1024 * 1024,
  inlineTotalBytes: 4 * 1024 * 1024,
  htmlChars: 600_000,
} as const;

/** The read side of a mailbox. Every method is a read: nothing here can change the mailbox (the read-state rule, decision 31). */
export interface MailReadPort {
  readonly provider: 'google' | 'microsoft' | 'imap';
  folders(): Promise<InboxFolder[]>;
  list(folderId: string, o?: ListOptions): Promise<InboxPage>;
  message(id: string, o?: GetOptions): Promise<InboxMessage>;
  conversation(threadId: string, o?: GetOptions): Promise<InboxConversation>;
  attachment(messageId: string, attachmentId: string): Promise<InboxAttachmentBytes>;
  /** The id (as the list shows it) of the mail with this Message-ID header, or null. A search, never a change. */
  findByMessageId(messageIdHeader: string): Promise<string | null>;
  /** "What changed" with the provider's cheapest read call. Never marks anything read. `token`: the one the last answer gave, or null the first time. */
  changes(folderId: string, token: string | null): Promise<InboxChanges>;
}

/** The explicit, user-triggered writes. Only the 'manage' tier has them; only the inbox write routes call them (apps/api/test/no-auto-send.unit.test.ts keeps it so). */
export interface MailManagePort {
  setRead(id: string, read: boolean): Promise<void>;
  setFlag(id: string, flagged: boolean): Promise<void>;
  archive(id: string): Promise<void>;
}

/** A message, folder or attachment the mailbox no longer has (moved, deleted, a stale link). */
export class InboxNotFound extends Error {}
/** The mail is too large to open here. */
export class InboxTooLarge extends Error {}
/** The mailbox cannot do this (for example no Archive folder). The text is plain words for the person. */
export class InboxUnsupported extends Error {}

/** The provider could not be reached, or did not answer in time. The inbox says so plainly; nothing was lost (the mail is still in the mailbox). */
export class MailUnavailable extends Error {}
/** The mailbox needs the person to connect it again (the provider refused the sign-in). `reason` is the mailbox's own status text. */
export class MailNeedsReconnect extends Error {}
/** A change was asked for on a mailbox connected for reading only. */
export class MailReadOnly extends Error {}

export const CHANGES_NEWEST = 25;
/** Opaque tokens: base64url JSON the client hands back untouched. A token that does not parse is a first call. */
export const sealToken = (o: unknown): string => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url');
export function openToken<T>(t: string | null | undefined): T | null { if (!t || t.length > 2000) return null; try { return JSON.parse(Buffer.from(t, 'base64url').toString('utf8')) as T; } catch { return null; } }
