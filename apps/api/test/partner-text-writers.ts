// The registry of every place that writes the text of a mail (rfq_message subject, body or recipients), sorted into those whose words reach a FREIGHT PARTNER and those whose words reach the
// customer. partner-text-writers.unit.test.ts finds every such write in the source by itself and fails when one is not listed here, so a new writer cannot appear unclassified;
// partner-text-no-customer.db.test.ts feeds distinctive customer facts through every partner writer and proves none of them reaches the partner's text or addresses.
// Not a test file itself.

/** How a partner writer keeps the customer out. `generated`: its words come from request-text.ts, which reads no customer row (and the Send route checks again);
 *  `guarded`: it runs assertNoCustomer (packages/sourcing/src/service/customer-guard.ts) on the text and the addresses before it writes; `refuses`: it refuses partner kinds outright;
 *  `delegates`: it writes through a listed writer. Every partner message is checked once more at send (prepareSend: 422 customer_in_partner_message). */
export type Guard = 'generated' | 'guarded' | 'refuses' | 'delegates';
export interface Writer { file: string; fn: string; kinds: string[]; guard: Guard; note: string }

/** Writers of partner-facing text: requests, reminders (the worker's chase and Aqeel's), follow-ups, edits of those drafts, revised requests, Aqeel's polish. */
export const PARTNER_TEXT_WRITERS: Writer[] = [
  { file: 'packages/sourcing/src/service/sourcing.ts', fn: 'draftForPartners', kinds: ['partner_request'], guard: 'generated', note: 'Start sourcing: one request per partner (partnerRequestMessage).' },
  { file: 'packages/sourcing/src/service/sourcing.ts', fn: 'editRequestDraft', kinds: ['partner_request', 'partner_reminder', 'partner_followup'], guard: 'guarded', note: 'A person (or Aqeel polish) edits a partner draft.' },
  { file: 'packages/sourcing/src/service/chase.ts', fn: 'chaseTick', kinds: ['partner_reminder'], guard: 'generated', note: 'The worker drafts a reminder (partnerReminderMessage). Drafts only.' },
  { file: 'packages/sourcing/src/service/replies.ts', fn: 'draftFollowup', kinds: ['partner_followup'], guard: 'guarded', note: 'Asking a partner again for what the reply left out, or the person\'s own text.' },
  { file: 'packages/aqeel/src/service/tools.ts', fn: 'prepare_reminder', kinds: ['partner_reminder', 'customer_reminder'], guard: 'generated', note: 'Aqeel drafts a reminder: to a partner (partnerReminderMessage) or to the customer (template).' },
];

/** Partner writers that write only through the writers above (no SQL of their own on rfq_message text). */
export const PARTNER_TEXT_DELEGATES: Array<{ file: string; fn: string; via: string[]; note: string }> = [
  { file: 'packages/answers/src/service/amend.ts', fn: 'applyAmendment', via: ['startSourcing'], note: 'Revised requests after the customer changed the RFQ: new drafts through startSourcing.' },
  { file: 'packages/aqeel/src/service/tools.ts', fn: 'prepare_partner_followup', via: ['draftFollowup', 'editRequestDraft'], note: 'Aqeel\'s follow-up to a partner.' },
  { file: 'packages/aqeel/src/service/ask.ts', fn: 'polish', via: ['editRequestDraft'], note: 'Aqeel polishes the person\'s note in a partner draft; the guard runs on the result.' },
  { file: 'packages/aqeel/src/service/ask.ts', fn: 'useTypedWords', via: ['editRequestDraft'], note: 'Back to the words the person typed.' },
];

/** Writers of customer-facing (or inside) text: never a partner kind. */
export const CUSTOMER_TEXT_WRITERS: Writer[] = [
  { file: 'packages/intake/src/service/drafts.ts', fn: 'upsertQuestionsDraft', kinds: ['customer_questions'], guard: 'refuses', note: 'Questions to the customer.' },
  { file: 'packages/outcome/src/service/aftersales.ts', fn: 'afterSalesTenant', kinds: ['customer_reminder'], guard: 'refuses', note: 'After-sales reminder to the customer.' },
  { file: 'packages/quoting/src/quotation/service.ts', fn: 'makeQuotation', kinds: ['quotation'], guard: 'refuses', note: 'The quotation mail.' },
  { file: 'packages/quoting/src/send/signature.ts', fn: 'addSignatureForSend', kinds: ['*'], guard: 'refuses', note: 'Adds the sender\'s own signature at send; the partner guard runs again on the next click (prepareSend checks before claiming).' },
  { file: 'apps/api/src/modules/quotation/quotation.controller.ts', fn: 'edit', kinds: ['quotation'], guard: 'refuses', note: 'Edits the draft quotation mail only (found by customer_quote).' },
  { file: 'apps/api/src/modules/rfqs/rfqs.controller.ts', fn: 'editMessage', kinds: ['customer_questions', 'customer_reminder'], guard: 'refuses', note: 'Refuses a partner_ kind with 409 partner_draft.' },
];
