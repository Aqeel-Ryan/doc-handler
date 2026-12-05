/**
 * The plain sentences the inbox routes answer with. Each has an Arabic entry in apps/web/lib/ar-strings.ts and is listed in apps/web/lib/server-strings.ts (a parity test keeps them together).
 * They never carry a mail's subject, sender or text, and never the provider's own error text.
 */
export const INBOX_TEXT = {
  notFound: 'That mail could not be found. It may have been moved or deleted.',
  tooLarge: 'This is too large to open here: open it in your mailbox.',
  reconnect: 'This mailbox needs to be connected again.',
  unavailable: 'Your mailbox did not answer, so nothing could be shown. Nothing was lost: try again in a minute.',
  readOnly: 'This mailbox is connected read-only.',
  noArchive: 'This mailbox has no Archive folder.',
  scanUnavailable: 'The attachment could not be checked for malware, so it was not opened: open it in your mailbox.',
  scanRefused: 'The malware scan refused this attachment, so it was not opened.',
} as const;

export const INBOX_TEXTS: string[] = Object.values(INBOX_TEXT);
