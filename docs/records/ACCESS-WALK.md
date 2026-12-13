# Access walk: every object, not only RFQs

## Roles round (5 Dec 2026): the walk is generated for six people

Four roles now (`docs/DECISIONS.md` 3 and 17): coordinator, manager, owner, admin; one role per login, and the Admin may mark an Owner "also a coordinator". The walk (`apps/api/test/access-walk.db.test.ts`, helpers in `access-walk.kit.ts`) reads the route table from the running app (a route or path parameter it cannot classify fails the first test) and gives every route a KIND. The kind, not a line per route, decides what each person may reach:

| Kind | Examples | Sara (coordinator, owns it) | Omar (another coordinator) | Mina (Sara's manager) | Owner | Admin | Other company |
|---|---|---|---|---|---|---|---|
| `rfq` | every `/rfqs/:id...` route | reaches | 404, never 403 | GET reaches, anything that changes it 403; 404 on a coordinator she does not manage and on an unassigned RFQ | 404 (a role refusal first is 403) | 404 (or 403) | 404 |
| `person` | a card, a "Not read as RFQs" row, an alert, an Aqeel card | reaches | 404 | refused | refused | refused | 404 |
| `mailbox` | `/mailboxes/:id/...` | reaches | 404 | 404 | 404 | pause, switch off sending, disconnect (never read or start) | 404 |
| `inbox` | `/inbox/:mailboxId/...` (read, search, attachment, mark read or unread, flag, archive; live from the provider) | reaches (her own personal mailbox, and the common mailbox to read) | 404 on Sara's mailbox; reads the common mailbox | 404 (403 on `GET /inbox/mailboxes`) | 404 (403 on the list) | 404 (403 on the list) | 404 |
| `company` | partners, customers, rate sheets, place aliases | reaches | reaches | 403 | 403 (a customer: reads) | 403 | 404 |
| `owner` | markup rules, tariff, sanctions reviewers | 403 | 403 | 403 | reaches | 403 | 403 (the Owner of another company 404) |
| `admin` | domains, invitations, people, manager assignment | 403 | 403 | 403 | 403 | reaches | 403 (an Admin of another company 404) |
| `reviewer` | decide a sanctions match | 403 (not named) | reaches (named) | 403 | 403 | 403 | 403 |

Added tests in the same file: **a coordinator opens NO RFQ that is neither theirs nor unassigned**, on every route that carries an RFQ id (404, never 403; the unassigned RFQ is reachable to both coordinators; the manager gets nothing on one she does not manage or on an unassigned one; the Owner and the Admin get nothing on any); the routes with no id, each with the roles it admits (any other role gets exactly 403); the lists hold only what the person may see (RFQs, cards, rows, mailboxes: the Admin sees the mailbox list and no mail); the Admin's settings read holds no markup, payment-terms or margin field and the Owner's no system field. `access-walk-ids.db.test.ts` keeps the second pass (ids in bodies, queries and headers), with the manager assignment (`PUT /team/users/:id/manager`) added. `roles.db.test.ts` and `staff-mfa.db.test.ts` cover deactivation, "also a coordinator", the Managers switch, the invitations, the last-holder rules, sanctions reviewers and the second sign-in factor.

What the Roles round removed from the walk: `POST /rfqs/:id/reassign`, the Owner's reach into colleagues' cards and rows (`notOwner`), `PATCH /settings` (now `/settings/policy` for the Owner and `/settings/system` for the Admin), and every "Owner sees all" expectation. What it added to the code: a manager's list shows `managersOff` when the switch is off; the original mail of an RFQ (`image-attachment`) is refused to a manager (404).

The text below is the record of the first walk (4 Dec 2026), kept as it was: "the Owner" in it means the single role of that time.

Test: `apps/api/test/access-walk.db.test.ts` (helpers in `access-walk.kit.ts`). It reads the route table from the running app. A route or path parameter it cannot classify fails it.
Company A: the Owner, Sara (the parent is hers) and Omar (a coordinator with no relation; coordinators see only their own and unassigned). Company B: another company.

For each id route it checks: the refusals (and that company A's data is unchanged), another parent's child under the caller's own RFQ (404, unchanged), foreign ids in query, body and header, and a positive control (the person who may see it gets none of 401, 403, 404 or 5xx; a state refusal such as 409 is accepted).

## Holes found and fixed

All the draft, reply and quote holes were inside one company (row-level security kept other companies out). They needed the id of the other RFQ's object, which anyone who could once read that RFQ has.

| # | Route | Who could do what | Fix |
|---|---|---|---|
| 1 | `PATCH /rfqs/:id/sourcing/drafts/:mid` | Under any RFQ of their own, a coordinator could rewrite the subject, text and recipients (including another address) of a partner draft on an RFQ they may not see | The draft must belong to `:id`, else 404 |
| 2 | `POST /rfqs/:id/sourcing/drafts/:mid/discard` | Same way: cancel it | Same |
| 3 | `POST /rfqs/:id/sourcing/replies/:rid/reread` | Same way: read another RFQ's partner reply again, which can replace its quote | The reply must belong to `:id`, else 404 |
| 4 | `POST /rfqs/:id/sourcing/replies/:rid/followup` | Same way: create or overwrite a follow-up draft to the partner on the other RFQ, with their own text | Same |
| 5 | `PATCH /rfqs/:id/sourcing/quotes/:qid` | Same way: change the price and terms of a quote on the other RFQ | The quote must belong to `:id`, else 404 |
| 6 | `POST /aqeel/drafts/:messageId/use-typed` | A person who had polished a draft and then lost the RFQ (or kept it read-only) could still put their old words back into the draft and was shown its recipients, subject and text | The RFQ must be visible (404) and theirs to change (403) |
| 7 | `POST /aqeel/drafts/:messageId/use-typed` | Anyone else's id answered 409, not 404 (nothing changed or leaked) | 404 |
| 8 | `POST /rfqs/:id/messages/:mid/reopen` | Another RFQ's message answered 409, not 404 (nothing changed) | 404 |
| 9 | `POST /triage/ignored/:id/make-rfq` (known) | When it failed, a card stayed behind and the Owner saw sender and subject of a private row | The card and the RFQ are made in one transaction (`makeRfqFromNoise`); test in `mail-visibility.db.test.ts` |

## Classification of the routes with an id (101)

Fixtures are real rows of company A, made through the API or SQL.

| Route | Parameter and object | Who gets what |
|---|---|---|
| `POST /mailboxes/:id/allow-send` | `id`: personal mailbox (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /mailboxes/:id/pause` | `id`: personal mailbox (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /mailboxes/:id/reading` | `id`: personal mailbox (SQL) | The parent is a person's: colleague 404, other company 404 |
| `DELETE /mailboxes/:id` | `id`: personal mailbox (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /triage/:id/mail` | `id`: triage card of a personal mailbox (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /triage/:id/make-rfq` | `id`: triage card of a personal mailbox (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /triage/:id/not-for-us` | `id`: triage card of a personal mailbox (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /triage/:id/reopen` | `id`: card closed as not for us (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /triage/ignored/:id/make-rfq` | `id`: personal "Not read as RFQs" row (SQL) | One person's alone: colleague, the Owner and other company 404 |
| `GET /rfqs/:id` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `PATCH /rfqs/:id` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/parties` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `PUT /rfqs/:id/parties` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/image-attachment` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/claim` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/pass-on` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/reassign` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/customer` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/customer-name` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/release-hold` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/confirm-image` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/lanes-review` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/lanes` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `PATCH /rfqs/:id/lanes/:laneId` | `id`: RFQ with two lanes (SQL); `laneId`: second lane | The parent is a person's: colleague 404, other company 404 |
| `DELETE /rfqs/:id/lanes/:laneId` | `id`: RFQ with two lanes (SQL); `laneId`: second lane | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/reviews/:rid/answer` | `id`: RFQ with two lanes (SQL); `rid`: open lane review | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/reviews/:rid/reopen` | `id`: RFQ with two lanes (SQL); `rid`: answered lane review | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/readiness` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/reply-to` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `PATCH /rfqs/:id/messages/:mid` | `id`: RFQ with two lanes (SQL); `mid`: customer draft message | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/timeline` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/messages/:mid` | `id`: RFQ with two lanes (SQL); `mid`: customer draft message | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/messages/:mid/reopen` | `id`: RFQ with two lanes (SQL); `mid`: failed message | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/messages/:mid/send` | `id`: RFQ with two lanes (SQL); `mid`: customer draft message | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/sourcing` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/start` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `PATCH /rfqs/:id/sourcing/drafts/:mid` | `id`: RFQ with two lanes (SQL); `mid`: partner request draft | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/drafts/:mid/discard` | `id`: RFQ with two lanes (SQL); `mid`: partner request draft | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/extend` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/close` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/replies` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/replies/:rid/reread` | `id`: RFQ with two lanes (SQL); `rid`: partner reply | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/replies/:rid/pick` | `id`: RFQ with two lanes (SQL); `rid`: partner reply | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/replies/:rid/followup` | `id`: RFQ with two lanes (SQL); `rid`: partner reply | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/sourcing/replies/:rid/files/:fid` | `id`: RFQ with two lanes (SQL); `rid`: partner reply; `fid`: reply file (stored) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/quotes` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/quotes/:qid/lanes` | `id`: RFQ with two lanes (SQL); `qid`: partner quote | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/quotes/:qid/confirm-image` | `id`: RFQ with two lanes (SQL); `qid`: partner quote | The parent is a person's: colleague 404, other company 404 |
| `PATCH /rfqs/:id/sourcing/quotes/:qid` | `id`: RFQ with two lanes (SQL); `qid`: partner quote | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/revise` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sourcing/sheet-quotes` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/compare` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/compare/run` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/compare/choose` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/margin` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/quotation` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/quotation` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/quotation/revise` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `DELETE /rfqs/:id/quotation` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `PATCH /rfqs/:id/quotation/message` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/quotation/pdf` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/outcome` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/outcome` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/pause` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/resume` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/reopen` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/handover/operations.pdf` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404, Owner and Admin 404; the manager reads it (round 2.3; the old `handover.pdf|csv` routes are gone) |
| `GET /rfqs/:id/handover/operations.csv` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404, Owner and Admin 404; the manager reads it (round 2.3; the old `handover.pdf|csv` routes are gone) |
| `GET /rfqs/:id/handover/accounts.pdf` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404, Owner and Admin 404; the manager reads it (round 2.3; the old `handover.pdf|csv` routes are gone) |
| `GET /rfqs/:id/handover/accounts.csv` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404, Owner and Admin 404; the manager reads it (round 2.3; the old `handover.pdf|csv` routes are gone) |
| `GET /rfqs/:id/booking` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404, Owner and Admin 404; the manager reads |
| `POST /rfqs/:id/booking/parties/confirm` | `id`: RFQ | As the RFQ: the holder works it, the manager 403, colleague, Owner, Admin and another company 404 |
| `POST /rfqs/:id/booking/legs/:leg/protection` | `id`: RFQ; `leg`: its booking leg (SQL) | As the RFQ: the holder works it, the manager 403, colleague, Owner, Admin and another company 404; a leg of another RFQ is 404 |
| `POST /rfqs/:id/booking/legs/:leg/refresh-protection` | `id`: RFQ; `leg`: its booking leg (SQL) | As the RFQ: the holder works it, the manager 403, colleague, Owner, Admin and another company 404; a leg of another RFQ is 404 |
| `POST /rfqs/:id/booking/legs/:leg/reply-read` | `id`: RFQ; `leg`: its booking leg (SQL) | As the RFQ: the holder works it, the manager 403, colleague, Owner, Admin and another company 404; a leg of another RFQ is 404 |
| `POST /rfqs/:id/booking/legs/:leg/protection-declined` | `id`: RFQ; `leg`: its booking leg (SQL) | As the RFQ: the holder works it, the manager 403, colleague, Owner, Admin and another company 404; a leg of another RFQ is 404 |
| `POST /rfqs/:id/booking/legs/:leg/draft` | `id`: RFQ; `leg`: its booking leg (SQL) | As the RFQ: the holder works it, the manager 403, colleague, Owner, Admin and another company 404; a leg of another RFQ is 404 |
| `POST /rfqs/:id/booking/legs/:leg/booking-declined` | `id`: RFQ; `leg`: its booking leg (SQL) | As the RFQ: the holder works it, the manager 403, colleague, Owner, Admin and another company 404; a leg of another RFQ is 404 |
| `POST /rfqs/:id/booking/legs/:leg/details` | `id`: RFQ; `leg`: its booking leg (SQL) | As the RFQ: the holder works it, the manager 403, colleague, Owner, Admin and another company 404; a leg of another RFQ is 404 |
| `POST /rfqs/:id/booking/legs/:leg/sent-by-hand` | `id`: RFQ; `leg`: its booking leg (SQL) | As the RFQ: the holder works it, the manager 403, colleague, Owner, Admin and another company 404; a leg of another RFQ is 404 |
| `GET /settings/protection-document` | none | Owner only; everyone else 403 |
| `POST /settings/protection-document` | none | Owner only; everyone else 403 |
| `GET /rfqs/:id/answers` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/answers/:aid/handled` | `id`: RFQ with two lanes (SQL); `aid`: customer answer | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/amendments/:pid/apply` | `id`: RFQ with two lanes (SQL); `pid`: change proposal | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/amendments/:pid/dismiss` | `id`: RFQ with two lanes (SQL); `pid`: change proposal | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/cancellation/confirm` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/cancellation/resume` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /rfqs/:id/sanctions` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `POST /rfqs/:id/sanctions/screen` | `id`: RFQ with two lanes (SQL) | The parent is a person's: colleague 404, other company 404 |
| `GET /sanctions/hits/:id` | `id`: sanctions hit (real screening) | The parent is a person's: colleague 404, other company 404 |
| `POST /sanctions/hits/:id/decide` | `id`: sanctions hit (real screening) | Reviewer only: non-reviewer 403 for any id, other company's Owner 404 |
| `POST /alerts/:id/read` | `id`: alert | One person's alone: colleague, the Owner and other company 404 |
| `GET /aqeel/cards/:id` | `id`: Aqeel card | One person's alone: colleague, the Owner and other company 404 |
| `POST /aqeel/cards/:id/show-again` | `id`: Aqeel card | One person's alone: colleague, the Owner and other company 404 |
| `POST /aqeel/cards/:id/dismiss` | `id`: Aqeel card | One person's alone: colleague, the Owner and other company 404 |
| `POST /aqeel/drafts/:messageId/use-typed` | `messageId`: Aqeel-polished draft | One person's alone: colleague, the Owner and other company 404 |
| `GET /partners/:id` | `id`: partner (API) | Company-wide: other company 404 |
| `PATCH /partners/:id` | `id`: partner (API) | Company-wide: other company 404 |
| `POST /partners/:id/routes` | `id`: partner (API) | Company-wide: other company 404 |
| `DELETE /partners/routes/:routeId` | `routeId`: partner route (API) | Company-wide: other company 404 |
| `GET /customers/:id` | `id`: customer with a contact (API) | Company-wide: other company 404 |
| `PATCH /customers/:id` | `id`: customer with a contact (API) | Company-wide: other company 404 |
| `POST /customers/:id/contacts` | `id`: customer with a contact (API) | Company-wide: other company 404 |
| `POST /customers/:id/not-duplicate` | `id`: customer; body `otherId`: another customer (decision 47: a coordinator's recorded "Not a duplicate"; nothing is merged) | Company-wide: other company 404; the other id of another company 404 |
| `POST /partners/:id/not-duplicate` | `id`: partner; body `otherId`: another partner | Company-wide: other company 404; the other id of another company 404 |
| `POST /dataset/export` | none (body `{ includeOptIn? }`) | The Owner only (403 for the Admin, a Manager and coordinators); rate-limited, audited |
| `GET /rates/sheets/:id` | `id`: rate sheet (API) | Company-wide: other company 404 |
| `POST /rates/sheets/:id/activate` | `id`: rate sheet (API) | Company-wide: other company 404 |
| `DELETE /rates/sheets/:id` | `id`: draft rate sheet (API) | Company-wide: other company 404 |
| `PATCH /margin-rules/:rid` | `rid`: markup rule (API) | Role only: coordinator 403, other company's Owner 404 |
| `DELETE /margin-rules/:rid` | `rid`: markup rule (API) | Role only: coordinator 403, other company's Owner 404 |
| `PATCH /tariff/:lid` | `lid`: tariff line (API) | Role only: coordinator 403, other company's Owner 404 |
| `DELETE /tariff/:lid` | `lid`: tariff line (API) | Role only: coordinator 403, other company's Owner 404 |
| `DELETE /settings/domains/:id` | `id`: company domain (API) | Role only: coordinator 403, other company's Owner 404 |
| `DELETE /settings/aliases/:id` | `id`: place alias (API) | Role only: coordinator 403, other company's Owner 404 |
| `DELETE /team/invites/:id` | `id`: invite (API) | Role only: coordinator 403, other company's Owner 404 |
| `PATCH /team/users/:id` | `id`: colleague (user) | Role only: coordinator 403, other company's Owner 404 |

Path parameters that are not an object id: `:provider(google|microsoft)` (one of two words), `/invites/:token` (public secret; a wrong one is 404), `/email-templates/:kind/:lang` (a name; it writes the caller's own company only, Owner only, checked that company A's wording does not change).

Routes with no path parameter are listed in the test as "no id" or "refs"; a new one fails the test.

## Ids in query, body and headers

Found by reading every zod schema, `@Query` and header read in `apps/api/src`.

| Where | Field | Refusal checked |
|---|---|---|
| sourcing start / replies / quotes | `partnerIds`, `partnerId`, `replyId`, `laneIds` | foreign id: 404, 400 or a state refusal |
| quote lanes, quote correction | `laneIds` | 400 |
| compare choose | `optionId` | 404 (409 for the other company) |
| outcome | `quote_id` | 400 when won; ignored and not stored when lost |
| image attachment | `?file=` (attachment name) | 404 |
| new RFQ, pick customer | `customer.id`, `customerId`, `contactId` | 422 |
| pass on, reassign | `toUserId` | 400 |
| customer change, assignment rules | `accountOwnerId`, `assigneeId` | 422 |
| markup rules | `customerId`, `ids` (order) | 400 |
| alerts | `ids` (read), `?before=` | nothing marked, nothing listed |
| card routes | `x-aqeel-card` header | another person's card is ignored and stays unused |

Not ids of another object: `imageRead.fields.attachmentId` on a new RFQ (a file name, only ever matched against that RFQ's own source mail), `quotation/pdf?version`, `audit?before` (Owner, own company), `archive?before` (a date), OAuth `state` and `code`. `POST /aqeel/ask` takes no id; its tools apply the RFQ rule themselves and are not part of this walk.

Not reached by the walk: the browser-test outbox (`/__e2e`, only with the fake send switched on, no ids).

## Open questions (no rule invented, nothing changed)

1. Answered 5 Dec 2026: customers and contacts are read by all; only the account owner and the Owner change them (no account owner: any coordinator); anyone creates; the Owner sets the account owner, a coordinator may only take an unowned customer for themselves. Partners and rate sheets unchanged. Tests: `owner-rules.db.test.ts`. The walk's positive control (Omar on an unowned customer) still passes.
2. Answered 5 Dec 2026: the duplicate note carries only `{ reference, assigneeName }`; the id is also taken out of the timeline entry. Test asserts the exact keys and that the other RFQ's id appears nowhere on the page (`owner-rules.db.test.ts`).
3. A sanctions reviewer sees every hit, including party name and RFQ reference of RFQs they may not otherwise open. A non-reviewer gets 403 (not 404) from "decide" whatever the id. Both are as built.
4. Answered 5 Dec 2026: starting to read a personal mailbox (and choosing its look-back) is the mailbox's own person's only; the Owner may pause or disconnect it, never start it (resuming a pause counts as starting). The common mailbox is started by the Owner.
5. Answered 5 Dec 2026: kept. It is audited (`rfq.made_from_colleague_mailbox`), shown on the RFQ timeline, and the mailbox's person gets one alert (`mail_made_rfq_by_other`). A personal "Not read as RFQs" row is that person's alone, so the Owner cannot reach this path from there (404); the same code covers it if that changes.
6. Alerts already raised keep their text (with the RFQ reference) after the person loses access to the RFQ.
7. "Make quotation" and the PDF route check file storage before access: with storage down anyone gets 503. Nothing is disclosed.


## Step 3b additions (5 Dec 2026)

The `/triage*` routes are gone (the old addresses answer 404 in the API; the web pages redirect to the Inbox). New routes, all walked in `access-walk.db.test.ts`: `GET /inbox/:mailboxId/changes`, `POST /inbox/:mailboxId/messages/:id/make-rfq`, `.../not-for-us`, `.../not-for-us/undo` (kind `inbox`: Sara on her own mailbox only; everyone else 404); `GET /inbox/todo` and `GET /inbox/panel` (coordinators; 403 for the Manager, the plain Owner and the Admin); `GET /inbox/bunch/:rfqId` (the coordinator who may see the RFQ; **the Manager gets 404 although she reads the RFQ page: no mail**; Omar 404 on Sara's RFQ). The panel's `?rfqId` query goes through the same RFQ visibility (second pass: classified in `access-walk-ids.db.test.ts`).

## Round 1.5 of batch 1 additions (7 Dec 2026): ask a colleague, cargo fit, the LCL digest

Every new route is in `apps/api/test/access-walk.db.test.ts` (the first test fails for a route that is not classified). The RFQ ones are the coordinator's who holds the RFQ: the Manager reads (GET) and is refused (403) anything that changes it; another coordinator, the Owner, the Admin and another company get 404.

| Route | Kind | Rule |
|---|---|---|
| `GET /rfqs/:id/colleague-questions` | RFQ | reads only: the questions of this RFQ and where each stands |
| `POST /rfqs/:id/colleague-questions` | RFQ | DRAFTS the mail; an address outside the company is 422 `outside_address`; nothing is sent |
| `POST /rfqs/:id/colleague-questions/:qid/answer` | RFQ, child `qid` | the coordinator enters the answer; another RFQ's question is 404 (the second pass of the walk) |
| `GET /rfqs/:id/cargo-flags` | RFQ | reads only: the stated facts and the flags |
| `POST /rfqs/:id/cargo-facts/remove` | RFQ | a person removes a fact that was read wrongly (`{ key }`, one of five words) |
| `GET /me/lcl-digest` | person's own | switch, address and digests of the caller only; 404 for everyone who writes no mail; no id in the path |
| `PUT /me/lcl-digest/address` | person's own | the caller's own address, inside the company only (422); no id in the path or the body |
| `GET /me/default-margin`, `PUT /me/default-margin` | person's own | the caller's own default margin (decision 77); 404 for a Manager, a plain Owner and the Admin; no id in the path or the body |
| `GET /customers/:id/margins` | people who work RFQs, own rows | the caller's own remembered margins for that customer; 404 for a Manager, the Owner and the Admin (they see none of it); another company's customer 404 |
| `PUT /customers/:id/margins/:marginId`, `DELETE /customers/:id/margins/:marginId` | person's own | only the caller's own row (another coordinator's id is 404); body `{ marginPct }` 0 up to under 100; audited without the figure |

The switch itself is the existing `PUT /me/choices/:key` and `POST /me/choices/change` (key `lcl_digest`); `apps/api/test/lcl-digest-api.db.test.ts` proves one person's answer never reaches another's. The reply of a colleague reaches the RFQ by the intake (`handleInbound`), not by a route.

## Round 3.2 additions (8 Dec 2026): the one source, the smart folders, "Needs me"

| Route | Kind | Rule |
|---|---|---|
| `GET /inbox/work?ids=` | coordinator only (403 for the Manager, the Owner, the Admin) | the work (step, tag, Needs me, folder) of each RFQ named that the caller may see; one they may not see is absent, never a tag (decision 12) |
| `GET /inbox/rfqs?folder=` | coordinator only (403 for the others) | the smart folders and "Needs me": the caller's own and unassigned RFQs only, as the board's list; Possible RFQs only counted |

`GET /inbox/todo` is removed (404 for everybody). `GET /inbox/panel` gains `work`. All walked in `access-walk.db.test.ts`; decision 61 (looking never changes a tag) in `apps/api/test/inbox-3b-api.db.test.ts` and `packages/intake/test/inbox-work.db.test.ts`.
