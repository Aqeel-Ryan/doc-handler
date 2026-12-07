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
  notHere: 'This mail is not in a folder where it can be made into an RFQ.',
  noRfqFromGone: 'The mailbox no longer has this mail, so an RFQ cannot be made from it. Use the New RFQ form.',
  notMade: 'No RFQ could be made from that mail.',
  scanRefused: 'The malware scan refused this attachment, so it was not opened.',
  // round 3.1 (decision 59: delete, move, several at once, folders, download all, address suggestions)
  noTrash: 'This mailbox has no Deleted Items or Trash folder, so nothing was deleted.',
  inTrash: 'This mail is already in Deleted Items.',
  defaultFolder: 'This is one of your mailbox\'s own folders: it cannot be renamed or deleted.',
  folderNotEmpty: 'Move or delete the mail and folders in this folder first: deleting it here would remove its mail for good.',
  folderExists: 'A folder of that name is already there.',
  cannotMove: 'A mail cannot be moved to that folder.',
  badName: 'That folder name cannot be used in this mailbox.',
  folderGone: 'That folder could not be found. It may have been renamed or deleted.',
  noAttachments: 'This mail has no attachments to download.',
  zipTooLarge: 'These attachments are too large to download together: download them one by one.',
  scanRefusedSome: 'The malware scan refused one of these attachments, so none were downloaded.',
  folderToMove: 'Choose the folder to move the mail to.',
  folderInTrash: 'This folder is already in Deleted Items.',
  folderWhereUnknown: 'Your mailbox did not say where this folder is, so it was not deleted. Try again in a minute.',
  tooManyAttachments: 'This mail has more than 50 attachments: download them one by one.',
} as const;

export const INBOX_TEXTS: string[] = Object.values(INBOX_TEXT);
