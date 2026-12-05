// The live mail port (reads only). The writes are in manage.ts, exported as '@spot/mail/manage'.
export * from './types.ts';
export * from './sanitize.ts';
export { withMailPort, guardProvider, portFor, type InboxOptions } from './open.ts';
export { GraphPort } from './graph.ts';
export { GmailPort } from './gmail.ts';
export { ImapPort, findArchiveFolder, imapFolderId, imapMessageId } from './imap.ts';
export type { ManageOp } from './manage.ts';
