export * from './parse.ts';
export * from './google.ts';
export * from './microsoft.ts';
export * from './mime.ts';
export * from './html.ts';
export * from './html-sanitize.ts';
export * from './replies.ts';
export * from './secret.ts';
export * from './net-guard.ts';
export * from './imap.ts';
export * from './smtp.ts';
export * from './autoconfig.ts';
export * from './mailbox-core.ts';
export * from './imap-mailbox.ts';
export * from './mailboxes.ts';
export * from './mailbox-oauth.ts';
export * from './sync/index.ts';
export * from './access.ts';
// Sending is not exported here: '@spot/mail/send' (send-door.ts), imported only by the Send route. Not wired to anything yet.
export { applyFooter, insertFooter, footerSnapshot, stampFooter, footerOwner, footerOnReplies, footerColumns, footerHashPart, fetchLogo, renderFooter, cleanLines, cleanLine, logoRefOf, FooterUnavailable, type FooterColumns, type FooterContext, type FooterDraftKind, type FooterLogoRef, type FooterObjects, type FooterRow, type FooterSnapshot, type InlineImage, type MailParts } from './compose/footer.ts';
export * from './footer-html.ts';
export { COMMON_CC_DEFAULT, ccCommonByDefault } from './compose/cc.ts';
export { replySubject, forwardSubject, replyRecipients, stripPrefixes, firstDraft, checkPatch } from './compose/build.ts';
// the pure compose types and errors (no door): the browser tests' fake provider (apps/api/src/modules/inbox/fake-inbox.ts) implements a ComposePort with them
export { ComposeGone, ComposeInvalid, LIMIT as COMPOSE_LIMIT, type ComposeDraft, type ComposePort, type DraftPatch, type StartArgs } from './compose/types.ts';
