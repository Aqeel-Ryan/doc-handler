# CHECKS-INVENTORY: every check, confirmation and block on the RFQ page, and who enforces it

Written 6 Dec 2026 (3d run, A1). It covers **what MARSA prepares**: the partner request, the quotation, the booking confirmation and the questions to the customer. Mail the user writes himself is NOT checked by MARSA (decision 42): a reply, reply all or forward he writes on RFQ mail is plain mail from his own mailbox, to anyone, with a notice (never a block) when it would show the customer's mail to a known partner or go to a party with an uncleared sanctions match, and one audit row, `rfq.mail_written_by_user` (who, when, which RFQ, written by the user, whether the original was included, whether a recipient was a known partner or a party with an open match; no address, subject or text; the application role cannot change or delete audit rows). The check "no customer in a partner mail" below therefore covers PREPARED mail only.

**Server or screen.** "server" means the API refuses the act whatever screen calls it; "screen" means only a page held it back. Result of this walk: **fifteen checks, all enforced by the server.** One was not when this inventory was started: *the customer name must be confirmed before a quotation is drafted* was held back only by the RFQ page (`readiness.quotation` was read by the page and by no route). It is now refused by `POST /rfqs/:id/quotation` and `/revise` (409 `not_ready`, the same words), with a test. No check remains that only a screen enforces, so nothing is left to move.

**The test.** `apps/api/test/checks-inventory.unit.test.ts` reads the table below and fails when a check lists no proof, when its proof file does not exist, or when the named test is not in that file; and when a check is marked "screen". The review screens (A1) call these same routes, so a check that blocks at the route blocks on the new screens; the browser journeys then walk the screens.

```json
[
 {
  "id": "customer_address_confirmed",
  "what": "An address that did not come from a verified sender is not written to until a person confirms it",
  "enforcedBy": "server",
  "where": "packages/quoting/src/send/prepare.ts (unconfirmedCustomerRecipient: 409 address_not_confirmed, at Send)",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "title": "an address that is not confirmed"
  }
 },
 {
  "id": "customer_name_confirmed",
  "what": "A quotation needs the customer's name confirmed (and a customer picked)",
  "enforcedBy": "server",
  "where": "apps/api/src/modules/quotation/quotation.controller.ts (rfqReadiness, 409 not_ready, at make and revise). BEFORE the 3d run only the RFQ page held this back",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "title": "THE SERVER refuses a quotation while the customer name is not confirmed"
  }
 },
 {
  "id": "lane_places_equipment",
  "what": "Both places confirmed, the mode's equipment, a customer and contact before any partner is asked",
  "enforcedBy": "server",
  "where": "packages/intake/src/service/readiness.ts via sourcing.ts (assertCanStartPartnerRequests: 409 not_ready)",
  "proof": {
   "file": "apps/api/test/sourcing-api.db.test.ts",
   "title": "not_ready"
  }
 },
 {
  "id": "duplicate_hold",
  "what": "A possible duplicate holds the RFQ until a person releases it with a note",
  "enforcedBy": "server",
  "where": "readiness.ts (field duplicate) at the same gate",
  "proof": {
   "file": "apps/api/test/sourcing-api.db.test.ts",
   "title": "not_ready"
  }
 },
 {
  "id": "image_read_confirmed",
  "what": "Fields read from an image are confirmed by a person before partners are asked",
  "enforcedBy": "server",
  "where": "readiness.ts (field image_unconfirmed) at the same gate",
  "proof": {
   "file": "apps/api/test/image-rfq-api.db.test.ts",
   "title": "image_unconfirmed"
  }
 },
 {
  "id": "partner_image_figures_confirmed",
  "what": "The figures read from a partner's image must be confirmed before the price can be chosen",
  "enforcedBy": "server",
  "where": "packages/quoting/src/compare/build.ts (an unconfirmed image quote makes the option not eligible)",
  "proof": {
   "file": "packages/quoting/test/image-read.db.test.ts",
   "title": "image"
  }
 },
 {
  "id": "coverage_confirmed",
  "what": "The coverage of every quote of the chosen option is confirmed once (422 coverage_question)",
  "enforcedBy": "server",
  "where": "packages/quoting/src/compare/choose-coverage.ts via chooseOption",
  "proof": {
   "file": "apps/api/test/compare-api.db.test.ts",
   "title": "coverage_question"
  }
 },
 {
  "id": "incomplete_acknowledged",
  "what": "An incomplete option can be chosen only after the person acknowledges what is not priced",
  "enforcedBy": "server",
  "where": "chooseOption (acknowledgedReasons, 422)",
  "proof": {
   "file": "apps/api/test/compare-api.db.test.ts",
   "title": "an incomplete option: choosing needs the acknowledgement"
  }
 },
 {
  "id": "sanctions_match_blocks",
  "what": "A prepared mail to a party with an uncleared sanctions match is blocked; stale lists warn",
  "enforcedBy": "server",
  "where": "packages/quoting/src/send/prepare.ts (sanctionsGuard, at Send)",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "title": "stale lists add a warning"
  }
 },
 {
  "id": "approval_before_send",
  "what": "A quotation needing a manager's approval (markup, credit terms, protection-document skip) is blocked until approved for the terms and hash now",
  "enforcedBy": "server",
  "where": "packages/quoting/src/send/prepare.ts (ensureApprovals, draftApproval, at Send)",
  "proof": {
   "file": "apps/api/test/approvals-api.db.test.ts",
   "title": "the send is blocked with the manager"
  }
 },
 {
  "id": "no_customer_in_partner_text",
  "what": "A partner mail never names the customer (subject, body, footer): refused when written and again at Send",
  "enforcedBy": "server",
  "where": "packages/sourcing (assertNoCustomer) and prepare.ts; the draft view now also warns when the footer names the customer",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "title": "one that names the customer is refused 422"
  }
 },
 {
  "id": "quotation_current_and_valid",
  "what": "A quotation that was replaced, withdrawn or is past its validity is not sent",
  "enforcedBy": "server",
  "where": "prepare.ts (quotation_not_current, quotation_expired)",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "title": "a wrong hash is 409 changed_read_again"
  }
 },
 {
  "id": "content_hash",
  "what": "What the person read (words, recipients, footer, file) is exactly what is sent; a change means read again",
  "enforcedBy": "server",
  "where": "packages/quoting/src/send/hash.ts and prepare.ts (409 changed_read_again, footer_changed)",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "title": "a wrong hash is 409 changed_read_again"
  }
 },
 {
  "id": "send_limits_and_mailbox",
  "what": "Sending only from the person's own mailbox that is allowed to send; the hourly cap",
  "enforcedBy": "server",
  "where": "prepare.ts (pickMailbox, hourly_cap)",
  "proof": {
   "file": "apps/api/test/send.db.test.ts",
   "title": "the hourly cap is per mailbox"
  }
 },
 {
  "id": "no_send_without_person",
  "what": "Nothing is sent without a person pressing Send",
  "enforcedBy": "server",
  "where": "apps/api/src/modules/send/send.controller.ts",
  "proof": {
   "file": "apps/api/test/no-auto-send.unit.test.ts",
   "title": "nothing sends without a person"
  }
 },
 {
  "id": "credit_limit_warning",
  "what": "A customer over the credit limit the Owner set is warned, never blocked (decision 20)",
  "enforcedBy": "server",
  "where": "packages/quoting (creditWarnings on the quotation)",
  "proof": {
   "file": "packages/quoting/test/payment-terms.db.test.ts",
   "title": "credit"
  }
 }
]
```

## Not a check (no block, on purpose)

Warnings that never block: stale exchange rates, the credit-limit warning (decision 20), a markup below the company's minimum ("you can still go on"), the unsent-footer notice. Each shows; none refuses.
