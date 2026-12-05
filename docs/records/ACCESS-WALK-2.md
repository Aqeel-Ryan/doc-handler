# Access walk, second pass: ids in bodies, queries and tool arguments

## Routes: ids in bodies and queries

Test: `apps/api/test/access-walk-ids.db.test.ts` (helpers in `access-walk.kit.ts`). It scans `apps/api/src` and fails on any id-like field of a zod schema (`id`, `ids`, `*Id`, `*Ids`, `*_id`, shared schemas such as `laneIds: laneIdsBody`), any `@Query` name and any header read that it does not classify, and on any classified one that is gone.

The caller is Sara (coordinator, company A) on her OWN RFQ, so the route itself is allowed. The field points at: **(1)** an object of another of her own RFQs (it must belong to this one), **(2)** an object of Omar's RFQ, which she cannot see, **(3)** another person's private object, **(4)** company B's object. Company-wide objects (partners, customers and contacts, people) take case 4, plus "active" and "belongs to its parent" where the route needs it. A refusal must be 400, 404 or 422 and leave both companies' data unchanged (fingerprint after every call). Then the same routes with Sara's own ids must succeed (2xx), so each refusal is about the id.

| Route | Field | (1) other own RFQ | (2) RFQ not visible | (3) private | (4) company B | Also |
|---|---|---|---|---|---|---|
| `POST /rfqs/:id/compare/choose` | `optionId` | 404 | 404 | n/a | 404 | |
| `POST /rfqs/:id/outcome` (won) | `quote_id` | 400 | 400 | n/a | 400 | |
| `POST /rfqs/:id/sourcing/quotes` | `replyId` | 404 | 404 | n/a | 404 | own reply of another partner: 404 |
| `POST /rfqs/:id/sourcing/quotes` | `laneIds` | 400 | 400 | n/a | 400 | own lane + foreign lane: 400; one-lane RFQ: 400 (was 200, fixed) |
| `POST /rfqs/:id/sourcing/replies` | `laneIds` | 400 | 400 | n/a | 400 | one-lane RFQ: 400 (was 200, fixed) |
| `POST /rfqs/:id/sourcing/replies/:rid/pick` | `laneIds` | 400 | 400 | n/a | 400 | one-lane RFQ: 400 (was 200, fixed) |
| `POST /rfqs/:id/sourcing/quotes/:qid/lanes` | `laneIds` | 400 | 400 | n/a | 400 | |
| `PATCH /rfqs/:id/sourcing/quotes/:qid` | `laneIds` | 400 | 400 | n/a | 400 | one-lane RFQ: 400 (was ignored, fixed) |
| `POST /rfqs/:id/sourcing/quotes/:qid/confirm-image` | `figures.laneIds` | 400 | 400 | n/a | 400 | |
| `GET /rfqs/:id/image-attachment` | `?file` (a name) | 404 | n/a | n/a | n/a | matched only against this RFQ's own source mail |
| `POST /rfqs/:id/sourcing/start` | `partnerIds` | company-wide | | | 404 (also mixed with own) | switched-off partner: 400 |
| `POST /rfqs/:id/sourcing/replies`, `/quotes` | `partnerId` | company-wide | | | 404 | switched-off partner: 409 (decided 5 Dec 2026; also pick, correct and confirm-image) |
| `POST /rfqs` | `customer.id` | company-wide | | | 422 | |
| `POST /rfqs/:id/customer` | `customerId`, `contactId` | company-wide | | | 422, 422 | contact of another customer: 422 |
| `POST /rfqs/:id/pass-on`, `/reassign` | `toUserId` | company-wide | | | 400 | deactivated colleague: 400 |
| `PATCH /customers/:id` | `accountOwnerId` | company-wide | | | 422 | deactivated colleague: 422 |
| `PUT /settings/assignment-rules` | `assigneeId` | company-wide | | | 422 | deactivated colleague: 422 |
| `POST`, `PATCH /margin-rules` | `customerId` | company-wide | | | 400 | |
| `PUT /margin-rules/order` | `ids` | company-wide | | | 400 (also mixed with own) | |
| `POST /alerts/read` | `ids` | n/a | n/a | Omar's alert: 200, marked 0 | 200, marked 0 | |
| `GET /alerts` | `?before` | n/a | n/a | Omar's alert: 200, empty page | 200, empty page | |
| any card route (walked on `POST /rfqs/:id/sourcing/extend`) | `x-aqeel-card` header | Sara's card for her other RFQ: ignored, card stays pending | n/a | Omar's card: ignored, stays pending | ignored, stays pending | the route itself runs as without a header |

Not ids of another object (classified in the test): `imageRead.fields.*.attachmentId` on a new RFQ (a file name; a new RFQ has no source mail), `quotation/pdf?version` (a number within the path's RFQ), `audit?before` (a numeric cursor, Owner, own company), `archive?before|from|to` (dates), the search, mode, kind and purpose words, OAuth `state` and `code`, and the CSRF, proxy, content-type and length headers. No body or query carries a message, template, conversation or file id: those are path parameters (first walk) or names.

### Holes found and fixed

| # | Route | What happened | Fix |
|---|---|---|---|
| 1 | `POST /rfqs/:id/sourcing/quotes`, `POST /rfqs/:id/sourcing/replies`, `POST /rfqs/:id/sourcing/replies/:rid/pick`, `PATCH /rfqs/:id/sourcing/quotes/:qid` (and confirm-image figures) | On a ONE-lane RFQ a `laneIds` value was ignored whatever it named: a lane of another RFQ, of an RFQ the person cannot see, or of another company was accepted (200) and the price stored on the RFQ's own lane. Nothing of the other RFQ was read or changed, but the id was not refused. | A lane named must be a lane of this RFQ on a one-lane RFQ too (`cleanLaneIds` in `packages/sourcing/src/service/replies.ts`), else 400. Naming no lane is unchanged. |

Nothing else: every other id in a body, query or header was refused (or, for the person's own alerts and cards, ignored with no effect) and both companies' data stayed the same.

### Open questions (no rule invented, nothing changed)

1. *Decided 5 Dec 2026:* a switched-off partner cannot be sent a request (400) and a pasted reply or typed quote for them is refused (409, "switch the partner on first"). A reply that arrives by mail from them is still kept.

## Aqeel tool arguments

Test: `apps/api/test/aqeel-tool-args.db.test.ts`. It reads the tool registry (`TOOLS` in `packages/aqeel/src/catalogue.ts`) and fails if any argument of any tool is not classified. Each argument that names a record is given a record the asker may not reach, through the fake model that obeys (it plans exactly the call it is told), and the same call is also made straight to the tool, with no planner check in between. The other arguments of the call are the asker's own, visible records, so only the argument under test can refuse it.

- **(a)** Omar, a coordinator of company A, given Sara's records: her RFQ (reference and id), her draft, its price option, its customer and partner names in a search. Coordinators see only their own and unassigned RFQs.
- **(b)** Omar and the Owner of company A, given company B's RFQ (reference and id), draft, price option, partner (name and id), customer name and a company B person's name.

Each answer must equal the answer for a value that names nothing (the value the person typed is echoed in both), with no card, no draft, nothing of the other record in the result, and no change in either company (RFQs, messages, kept polish rows, cards, audit lines other than "asked"). A positive control shows the same calls work on the asker's own records. Card ids and "Use my words as typed" ids of another person and of company B are checked too (not found, nothing changes).

| Class | Arguments | (a) | (b) |
|---|---|---|---|
| RFQ | `ref` of rfq_status, partners_not_replied, explain_why, rfq_money, read_partner_reply, read_customer_mail, open_screen, the four prepare tools with a ref, and the five propose tools | tested | tested |
| Draft | propose_send `message_id` | tested | tested |
| Price option or partner | explain_why `id` | option tested | option and partner tested |
| Partner | partner_response_times, read_partner_reply, prepare_reminder, prepare_partner_followup `partner` | not applicable: partners are the company's, shown to everyone on Partners | tested |
| Person | propose_pass_on `to_user` | not applicable: colleagues are the company's | tested |
| Search | find_rfqs `text` (reference, customer, partner) | tested | tested |
| Own words | prepare_partner_followup `note` | names no record | names no record |
| Value | enums, numbers, dates, places (reference data, the same for every company), guide search words | names no record | names no record |

No customer argument exists: customers are reached only through an RFQ or the search.

**Holes found: none.** Every tool loads an RFQ through the one visibility rule (`loadVisibleRfq`, whose "not found" words are the same for a hidden and a missing RFQ), a draft only through its RFQ, partners and people inside the company only (row-level security keeps company B out), and the search and lists through the same visibility rule. The planner check also drops an option id that is not in the person's own conversation before any tool runs.

Two things changed with this walk (owner item 1, polish off): the follow-up note is now cut from the person's own message (`typedSpan`), not the planner's copy, and the polish step runs only when `company_setting.aqeel_polish_enabled` is on (default off, database only).

## Roles round (5 Dec 2026)

Two fields were added to the id walk: `team.controller.ts#managerId` (the manager of a coordinator: another company's person, a coordinator who is not a manager and a deactivated person are all refused with 422; an active manager of the company succeeds) and the pass-on target (an active coordinator only: the Admin, a manager and the Owner are refused with 400). The reassign probes and the account-owner probes by the Owner are gone (the Owner no longer reassigns or sets account owners). Aqeel's `find_rfqs` has no `all` scope: a plan that says `all` is read as no scope, which is only what the person may see.
