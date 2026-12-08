// The send side of a message, WITHOUT the send itself: the hash, the signature, the checks and the claim, and what is recorded after. The one call that puts mail on the wire is in
// apps/api/src/modules/send/send.controller.ts (apps/api/test/no-auto-send.unit.test.ts keeps it the only one). Nothing in this folder calls a send door.
export { messageHash, attachmentShaFor, type HashedMessage } from './hash.ts';
export { addSignatureForSend, type SignatureResult } from './signature.ts';
export { sanctionsLines, type SanctionsLines } from './lines.ts';
export { prepareSend, refreshFooter, footerOf, pickMailbox, recordSent, recordSentWhatsApp, recordFailed, reopenFailed, markSentByPerson, releaseToDraft, type Released, type Prepared, type ClaimedMessage, type MailboxToUse, type CurrentText, type ClaimedFooter, type Refreshed, type ClaimedWhatsApp } from './prepare.ts';
export { draftView, type DraftView } from './view.ts';
export { STUCK_SENDING_MS, stuckAfterMs, isStuckSending } from './stuck.ts';
