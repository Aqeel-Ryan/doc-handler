/**
 * The plain sentences the compose routes answer with (step 3c). Each has an Arabic entry in apps/web/lib/ar-strings.ts and is listed in apps/web/lib/server-strings.ts (the parity test keeps them together).
 * They never carry a mail's subject, an address or the provider's own error text. `{reference}` and `{address}` are filled in by the web from the answer's params.
 */
export const COMPOSE_TEXT = {
  manageFirst: 'Allow managing mail first: your mailbox can only be read for now.',
  needOwn: 'You need your own connected mailbox to reply to mail from the common mailbox.',
  rfqMail: 'This mail belongs to RFQ {reference}: send it from the RFQ.',
  rfqNotYours: 'This mail belongs to an RFQ you cannot work on. Ask the person who holds it.',
  alreadySent: 'This draft is not in your Drafts any more: it was most likely already sent.',
  draftGone: 'That draft could not be found. It may have been sent or deleted.',
  sendUnavailable: 'Your mailbox did not answer, so the mail was not sent. Your draft is still in Drafts: try again in a minute. If the draft is gone from Drafts, look in your Sent folder first.',
  sendNotAllowed: 'Your mailbox has not been allowed to send. Allow managing mail on the Mailboxes page, then send.',
  sendPaused: 'Sending from your mailbox is paused.',
  noRecipient: 'Add an address to send this to.',
  badAddress: 'One of the addresses is not an email address.',
  tooBig: 'That is too large: a file is 20 MB at most, and all the files together 25 MB.',
  tooMany: 'There are too many recipients or files.',
  fileBlocked: 'This kind of file cannot be sent by email.',
  fileEmpty: 'The file is empty.',
  noDrafts: 'This mailbox has no Drafts folder.',
  noticeUnknown: 'That notice is not known.',
  badBody: 'Send the text or the HTML of the message, not both.',
  mustUsePlain: 'This is not an RFQ mail: write it in your mailbox.',
} as const;
export const COMPOSE_TEXTS: string[] = Object.values(COMPOSE_TEXT);
