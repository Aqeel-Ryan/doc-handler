# Quiet by default: every alert kind, who gets it, and who is waiting

Written 5 Dec 2026, step 3b (decision 37, item 7). The rule: **an alert is raised only when someone is waiting on that person.** Anything else is not an alert: it is a mark in the list, a line in the timeline, or nothing. `apps/api/test/alerts-quiet.unit.test.ts` reads the source and fails if a kind is raised that is not in the first column of this table (or listed here as raised and no longer in the code), so a new kind cannot arrive without its reason.

Audited: every `INSERT INTO alert`, `alertAssignee(...)` and `noteAlert(...)` in `packages/*`, `apps/api` and `apps/worker` (kernel has none; `packages/access`, `answers`, `intake`, `outcome`, `quoting`, `sanctions`, `sourcing`).

| Kind | Status | Who receives it | Someone is waiting on that person because... |
|---|---|---|---|
| `rfq_new` | raised | the coordinator the RFQ was given to | a customer's request is now theirs and nobody else will do it |
| `rfq_unclaimed` | raised, once | every coordinator (and an Owner who is also a coordinator) | a customer has waited the company's unclaimed time and nobody holds the RFQ |
| `mail_on_rfq` | raised, **narrowed** | the RFQ's assignee | an OUTSIDE party wrote on their RFQ and no reader of ours already told them (a partner's reply and the customer's answer raise their own alert). A colleague's mail, or our own mail seen again, no longer alerts. Before: every linked mail. |
| `partner_replied` | raised | the RFQ's assignee | a partner answered and the reply is waiting to be read |
| `customer_answered` | raised | the RFQ's assignee | the customer answered a quotation, or wrote before one was sent |
| `review_open` | raised | the RFQ's assignee | a reading needs a person (a reply, a mail, a second-lane review that nobody can decide for them) |
| `draft_ready` | raised, **narrowed** | the RFQ's assignee | a draft was made by the clock or by someone else (a chase reminder after the wait time, a customer reminder after the wait time) and waits for them. NOT raised for the drafts a person just asked for by pressing "start sourcing" (they are looking at them). |
| `chase_exhausted` | raised | the RFQ's assignee | a partner did not answer after the last reminder: a person must call |
| `mail_unhandled` | raised, **narrowed** | the mailbox's person (the common mailbox: every coordinator) | a mail could not be read at all (reason `processing_failed`): a person must look. Raised when it happens, once. No other Possible RFQ alerts: nobody is waiting on a mail that only looks like an RFQ. Before: every card, after the unclaimed time. |
| `approval_needed` | raised | the manager the request is addressed to | a coordinator cannot send until they decide |
| `approval_reminder` | raised, once | the same manager | the request waited the company's approval time |
| `approval_decided` | raised | the coordinator who asked | they cannot send, or must change the terms, until they read the decision |
| `sanctions` | raised | the people the Owner named as sanctions reviewers (never the Owner as such) | a possible or confirmed match stops an RFQ until a reviewer decides |
| `account_locked` | raised | the Admin | a person is locked out and waits for the Admin |
| `quote_expiring` | removed | (was: the RFQ's assignee) | nobody is waiting: it only said a date was near. The reminder DRAFT after the wait time (`draft_ready`) is what waits on the person. The count is still kept (`expiry_alerted_at`). |
| `rfq_expired` | removed | (was: the RFQ's assignee) | nobody is waiting: the RFQ closed itself and the timeline, the archive and the outcome say so |
| `approval_withdrawn` | raised, **restored for the coordinator** (owner ruling, 5 Dec 2026) | the coordinator who holds the RFQ (after a pass-on, the NEW holder); never the manager | the coordinator believes the quotation is waiting on a manager and the customer is waiting on them, but the request no longer stands: the manager was removed or deactivated, Managers were switched off, the terms were changed by someone else (the manager's check that found them changed, or anyone but the holder), the quotation was replaced or withdrawn by someone else, or the RFQ was passed on. Once per RFQ per change, in fixed words with the reason. NOT raised when the coordinator themselves withdraws, edits the terms or replaces the quotation, for an RFQ nobody holds, or for an approved request. |
| `colleague_answered` | raised, once per question | the coordinator who holds the RFQ (else the one who asked) | a colleague inside the company replied to a question the coordinator asked (decision 48): the coordinator must read the colleague's mail and ENTER the answer on the RFQ. Raised by `noteColleagueReply` (`packages/intake/src/service/colleague.ts`) when the reply is linked to the RFQ by its thread. No text of the reply is read or kept. |
| `lcl_digest_ready` | raised, once per week made | the person whose own LCL RFQs the weekly list covers | the worker prepared their weekly LCL list (decision 50) and it waits for them to open as a draft in their own mailbox and send. Only for a person who switched it on; none for another person. Raised by `lclDigestTenant` (`packages/outcome/src/service/lcl-digest.ts`). |

## Reasons for each change

- **`mail_on_rfq`** was the loudest: it fired for every linked mail, including a colleague's copy and a mail our own mailbox saw again, and it doubled the partner and customer alerts. It now fires only when an outside party wrote and nothing else told the person.
- **`mail_unhandled`** told people about cards of mail "that needs a person". Those cards are gone (decision 13 and the third-batch ruling): a mail with a sign of being an RFQ is a small "Possible RFQ" mark in the list, with no alert. Only a mail that FAILED to be read raises one plain alert, so nothing is lost.
- **`draft_ready` at "start sourcing"**: the person pressed the button a moment ago.
- **`quote_expiring`, `rfq_expired`**: information with no one waiting. The expiry is a visible STATE instead: the "Expired" chip on the RFQ's inbox row and the board's list state (tests: `apps/api/test/inbox-3b-api.db.test.ts`, `e2e/specs/board.spec.ts`, `e2e/specs/inbox-rfq.spec.ts`).
- **`approval_withdrawn`** was removed with the others and the owner restored it, for the one person it concerns (decision 37 item 7): the coordinator who thinks their request is with a manager. Cancelled by anything but their own click, they would wait for a decision that can never come. Sent by `cancelWhere` (`packages/quoting/src/approval/service.ts`); tests in `packages/quoting/test/approval.db.test.ts` ("approval_withdrawn: ..."). **The manager is not told when the coordinator withdraws:** judged not to meet the rule: at that moment nothing is left for the manager to decide (their "needs your approval" item goes away by itself), so nobody is waiting on them; the timeline and the audit log say it. (Owner may overrule.)

Not alerts, on purpose (shown quietly): a Possible RFQ mark; a new mail in the list (the inbox's own "what changed" call, `GET /inbox/:mailboxId/changes`, and the unread count); the "what changed since you last looked" line in the panel; the To do count.

**F2 (Possible RFQs are not read before a person presses "Make an RFQ from it"): no alert changed.** `mail_unhandled` is still raised only for a mail that FAILED to be read; since a Possible RFQ is not read at all it cannot fail, so the alert now concerns mail the rules settled as an RFQ and the readers then failed on (`processing_failed`).

No alert names a sender, a subject or a colleague; none carries mail text, a price or an address.
