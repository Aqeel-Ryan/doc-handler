// The live mail port (reads only). The writes are in manage.ts, exported as '@spot/mail/manage'.
export * from './types.ts';
export * from './sanitize.ts';
export { MailAccessEnded, assertMailReadable } from '../access.ts';
export { withMailPort, guardProvider, portFor, type InboxOptions } from './open.ts';
export { GraphPort } from './graph.ts';
export { SamplePort, SAMPLE_MAILS, sampleMailItem } from './sample.ts';
export { GmailPort } from './gmail.ts';
export { ImapPort, findArchiveFolder, findTrashFolder, imapCriteria, imapFolderId, imapMessageId, kindOfFolder } from './imap.ts';
export { graphListQuery } from './graph.ts';
export { gmailQuery } from './gmail.ts';
export type { ManageOp, ManageResult, FolderOp, ManyResult } from './manage.ts';
