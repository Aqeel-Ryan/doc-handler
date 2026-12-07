# DRIFT AUDIT: the code as built against `docs/DECISIONS.md` (5 Dec 2026)

> **Update 7 Dec 2026 (round 2.1, batch 2):** this audit is dated; where it names `quoteValidDays` (row on quote validity) or `credit_cost_pct_per_30` (row 7) those settings are RETIRED (decisions 54 and 56, migration 0062), and the blocked-country list is now editable by the Owner on the Policy page (decision 21). It is not rewritten: read it as of its date.

Read-only audit of the code as it stood on 5 Dec 2026. Nothing was changed, run or called. Paths are relative to the repo root; `file:line` is as read. `[unverified]` marks anything not confirmed in code. No file looked half-edited while reading; if another agent changed a file since, line numbers may have moved.

Headline: the code has TWO roles (`packages/access/src/permissions.ts:7`). Managers, Admin, the partner protection document, the booking confirmation to the partner, WhatsApp and learning from reviews are not built (searched by name: no code, and `docs/plans/LEARNING.md` does not exist; `docs/plans/` holds only `AQEEL.md` and `SPOT-PLAN.md`). Everything the Owner does today is therefore a mixture of the four roles in the definitions.

---

## 1. Behaviour that depends on the Owner role today

Role column key: **SC** Sales coordinator, **Mgr** Manager, **Own** Owner, **Adm** Admin, **should go** = the new definitions give it to nobody (or take it from the Owner), **not listed** = no definition mentions it, the owner must place it.

### 1a. The Round 11 behaviours the owner flagged

| Behaviour | Where | Belongs to | Note |
|---|---|---|---|
| Owner makes an RFQ from a colleague's personal-mailbox card ("Make an RFQ from it") | `apps/api/src/modules/triage/triage.controller.ts:88-98` uses `cardVisibleSql`, which lets the Owner through (`packages/intake/src/service/mail-access.ts:10-11`); no `may_open`-style check on this route (the `mail` route has one, :75-81). The RFQ is made for the Owner (`makeRfqFromCard(... req.session.id ...)`, :95). The timeline even records `rfq.made_from_colleague_mailbox` (`apps/web/app/(app)/rfqs/[id]/page.tsx:149`). | **should go** | Definitions: cards of a personal mailbox belong to that user only and "no other role sees or acts on them". Also "Not for us" and Undo on a colleague's card (`triage.controller.ts:102-106`, `:122`) work for the Owner for the same reason. |
| Alert to the Owner about a colleague's stale card | `packages/intake/src/service/unclaimed.ts:55-76` (`alertUnhandledMail`: owners selected :58, text names the colleague "in the mailbox of {person}" :69-72, kind `mail_unhandled`); run by the worker (`apps/worker/src/main.ts:39`). | **should go** (for personal-mailbox cards). The coordinator whose mailbox it is should be the one alerted [owner to decide]. | Not listed for the Owner. For the common mailbox no role is named as recipient: decide. |
| Owner sees personal-mailbox cards | `packages/intake/src/service/mail-access.ts:10-11` (`cardVisibleSql` = common/own OR role is owner). Used by the card list (`triage.controller.ts:26`), the count on the board (`rfqs.controller.ts:215`), Aqeel's "mail needing a person" count (`packages/aqeel/src/service/tools.ts:159`), make/not-for-us/reopen (`triage.controller.ts:77,90,104,122`). `inbound.ts:470-476` comment confirms "A card of a personal mailbox is seen by the Owner too". | **should go** | Subject, sender and reason of a colleague's mail are shown to the Owner today. |
| Owner sees counts of colleagues' "Not read as RFQs" rows | `triage.controller.ts:46-53` (`othersCounts`: name and number per colleague); shown in `apps/web/components/features/triage/IgnoredList.tsx:41-46`. The rows themselves are already own-only (`mail-access.ts:13`). | **should go** | Even a count tells the Owner about a colleague's personal mail; also breaks decision 13 ("never shown to anyone"). |
| Owner's "all RFQs" visibility | `packages/kernel/src/visibility.ts:15-16` (role owner OR setting `all` = every RFQ); `canEditRfq` returns true for the Owner (:24). The same viewer is rebuilt in: `apps/api/src/modules/rfqs/rfqs.controller.ts:141-144`, `archive/archive.controller.ts:13-16`, `rates/rates.controller.ts:93-94`, `answers/answers.controller.ts:26-27`, `compare/compare.controller.ts:37-38`, `sourcing/sourcing.controller.ts:52-53`, `sanctions/sanctions.controller.ts:35-36`, `quotation/rfq-access.ts:13-14`, `packages/aqeel/src/service/context.ts:14-15`. | **should go** | Owner "does not work on RFQs" and sees no per-RFQ work; Admin sees none; Manager sees only own coordinators' RFQs (not built). |
| The company setting "Every coordinator sees every RFQ" | `apps/api/src/modules/settings/settings.controller.ts:15` (enum `own_and_unassigned`/`all`), `:60`; `packages/db/migrations/0001_spot.sql:101`; `apps/web/components/features/settings/SettingsForm.tsx:107-112` (option text and hint "The Owner always sees all of them"); exposed to every page by `apps/api/src/modules/auth/auth.controller.ts:68,75`. | **should go** | Decision 12: no "all RFQs" option. |
| Board "All" scope and Aqeel `scope: all` | `apps/web/components/features/rfqs/RfqFilters.tsx:6,19,23`, `apps/web/app/(app)/rfqs/page.tsx:10`, `rfqs.controller.ts:188-194,213` (counts.all); Aqeel `packages/aqeel/src/catalogue.ts:23` (`scope` enum includes `all`), `tools.ts:91-92`. | **should go** as a label / as a way to widen; for a coordinator with the default setting it only means "all that I may see" (own + unassigned). | Conflict in wording and, for the Owner or with setting `all`, in effect. The word should be "Everything I may see" or removed. |

The new definitions do not list, so these must be removed: the Owner seeing or acting on any colleague's personal-mailbox card; the stale-card alert to the Owner; the Owner's counts of colleagues' ignored mail; the Owner (and the setting) seeing every RFQ; the Owner editing, claiming, passing on, reassigning and sending on any RFQ (see 1b); the Owner receiving the "nobody claimed it" alert.

### 1b. RFQ work done by the Owner

| Behaviour | Where | Belongs to | Note |
|---|---|---|---|
| Owner may change any RFQ (edit, partner requests, compare, quotation, Send) | `visibility.ts:24` (`canEditRfq`); `quotation/rfq-access.ts:20`; `sourcing.controller.ts:59`; `compare.controller.ts:39-40`; `rfqs.controller.ts:155-158`; `send.controller.ts:63-66` (`mustEdit` + `rfq.send`); matrix `permissions.ts:33-34,43` (Owner `rfq.work`, `rfq.view`, `rfq.send` = yes) | SC only; **should go** for Owner | Owner "does not work on RFQs". |
| Owner reassigns any RFQ | `packages/intake/src/service/rfq.ts:119-121`; route `rfqs.controller.ts:494-499`; button `apps/web/components/features/rfqs/RfqActions.tsx:38` (only `isOwner`) | **should go** (no role in the definitions assigns; allotting is by a supervisor's email, decision 4) | Who may reassign is a decision for the owner. |
| Owner passes on any RFQ (a coordinator only their own) | `rfq.ts:111-116`; `rfqs.controller.ts:393` (`canPassOn: role === 'owner' || assignee`); Aqeel `packages/aqeel/src/service/cards.ts:60` (pass-on card allows Owner) | Coordinator for own RFQs; Owner part **should go** | |
| Owner may claim (unassigned) | same `canEditRfq` rule (unassigned: anyone) | SC | |
| Owner's own mail cards: a forwarded mail to the Owner's mailbox becomes the Owner's RFQ; journeys 2-7 are run by the Owner in a browser | `e2e/specs/journeys.spec.ts:183-363`, `journey-support.ts:13` (`OWNER_MAILBOX`) | **should go** | The browser journeys themselves use the Owner as the working coordinator. They must be rewritten to use a coordinator. |
| Owner uses Aqeel as an RFQ worker (all tools, cards) | `packages/aqeel/src/service/context.ts:8,36`, `cards.ts:43-51`; `tools.ts:443` (`create_rfq`) | SC; **should go** for Owner | |
| Owner as sanctions decider (clears or confirms a hit) | `permissions.ts:42,50-54`; `packages/sanctions/src/service/decisions.ts:10-18`; web `rfqs/[id]/page.tsx:129`; Aqeel `tools.ts:161` (count of open hits shown to reviewers) | Owner names reviewers (**Own**); the Owner clearing a hit is **not listed**; a named reviewer is a coordinator flag (**SC**) | Decide: may the Owner clear? |

### 1c. Settings, policy, people and mail (Owner-only today)

| Behaviour | Where | Belongs to | Note |
|---|---|---|---|
| Change company settings (all fields in one PATCH) | `settings.controller.ts:81` (`!== 'owner'`); fields :14-47; page `apps/web/app/(app)/settings/page.tsx:13,24-31` | Split, see next rows | One switch of "owner" mixes Owner and Admin settings. |
| Default markup (`defaultMarginPct`), minimum markup per mode (`minMarginPct`) | `settings.controller.ts:22,24`; margin rules `compare.controller.ts:83,90` (`margin.manage`); `permissions.ts:18,38` | **Own** | "When approval is needed" and Manager approval of markup: not built. |
| Quote validity (`quoteValidDays`), quote currency, FX max age, volumetric divisor, RFQ wait hours, unclaimed alert hours | `settings.controller.ts:23,25-29,17` | validity: **Own**; the others **not listed** | |
| Payment-terms switch and policy; customers' standing terms (kind, days, credit limit) | `settings.controller.ts:41-44` (`paymentTerms*`, `creditCostPctPer30`); `customers.controller.ts:82` (`policy.manage`); `permissions.ts:19,39`; web `customers/[id]/page.tsx:12`, `CustomerView.tsx:96-135` | **Own** | Manager approval of credit terms: not built. |
| Destination tariff | `apps/api/src/modules/tariff/tariff.controller.ts:28` (`tariff.manage`); `permissions.ts:17` | **Own** | |
| Who is a sanctions reviewer; "coordinators may clear" | `team.controller.ts:48` (patch flag), `TeamView.tsx:21` (column); `settings.controller.ts:35`; `permissions.ts:50-54` | **Own** | |
| Sanctions list files import | `sanctions.controller.ts:59` (`sanctions.manage`); `permissions.ts:21` | **Adm** | Admin "sanctions list files". |
| Company's blocked-country list | `settings.controller.ts:36`; `packages/sanctions/src/service/screen.ts:67`; `sanctions.controller.ts:52` | **not listed** | See part 3. |
| Email template wording and locks | `quotation.controller.ts:124` (`settings.manage`); web `apps/web/app/(app)/settings/email-templates/page.tsx:11`, `settings/page.tsx:30` | **Own** ("template locks") | |
| Team: invite, change role (owner/coordinator), handle, deactivate, reset someone's two-step | `team.controller.ts:30,37,46,48`; `TeamView.tsx:12-16,65,129-154`; `packages/access/src/mfa.ts:107`; invite page `apps/web/app/(auth)/invite/[token]/page.tsx:7,31-32` | **Adm** | Roles offered are only owner/coordinator. |
| Company domains | `settings.controller.ts:98,111` | **Adm** | |
| Mailboxes: connect the common mailbox, start reading it, see every mailbox, pause or disconnect anyone's | `packages/mail/src/mailboxes.ts:55-62` (list), `:66-67`, `:72-73`, `:77-79`, `:213-217` (`loadForChange`), `:255-259`; UI `MailboxesView.tsx:24,41,66,68`; `mailbox.controller.ts:88-95` | **Adm** | Owner today may pause or disconnect a colleague's personal mailbox: **should go** for the Owner. Starting a personal mailbox is already its own person only (:255-259). |
| Security settings (`mfaRequired`, `mailViaGateway`), image-reads-per-day cap, Aqeel caps and retention, Aqeel on/off | `settings.controller.ts:34,37-40` | **Adm** (caps, security); Aqeel "learning settings" **Own** | |
| Aqeel usage per person (count and cost, never content) | `apps/api/src/modules/aqeel/aqeel.controller.ts:94-97`; `packages/aqeel/src/service/store.ts:49` | **not listed** (a report or a cap?) | |
| Working days, hours, time zone, holidays | `settings.controller.ts:18-20`, `:123` | **not listed** | |
| Place aliases | `settings.controller.ts:141,152` (`alias.manage`) | **not listed** (suggest Owner or SC) | |
| Lane / assignment rules (who gets which RFQs) | `settings.controller.ts:183` | **not listed** | Decision 4 only names allotting by email. |
| Audit log | `apps/api/src/modules/system/audit.controller.ts:14`; `apps/web/app/(app)/audit/page.tsx:12`; `Sidebar.tsx:50` | **not listed** (Admin sees no RFQs: the log names RFQs) | |
| Owner password reset on the server | `packages/access/src/owner-reset.ts:20` (CLI; END-CHECKLIST 2.9); company creation `packages/access/src/company.ts:27` | **Adm** | |
| Account owner of a customer (Owner sets, coordinator takes if none) and edits any customer | `permissions.ts:72-83`; `customers.controller.ts:29,86-87,115`; `rfqs.controller.ts:540`; `CustomerView.tsx:17,33,104` | SC for work; the Owner's right to edit **should go** [owner to decide] | |
| Partners, rate sheets, FX rates entry | `permissions.ts:15-16,35-36` (both roles); `fx.controller.ts:35` | **SC** (partners, rate sheets); FX entry **not listed** | Matches "Partners and rate sheets as now". |

### 1d. Other places that read the role

Alerts: the "nobody has claimed it" alert goes to EVERY active person including the Owner (`unclaimed.ts:34-36`); a confirmed sanctions match alerts every Owner (`sanctions/src/service/decisions.ts:59-62`, `screen.ts:114-117`); stale cards alert Owners (1a). Web displays of the role: `Sidebar.tsx:128`, `AccountView.tsx:46`. Aqeel: WhatsApp money keys are removed unless "the Owner allows prices" (`packages/aqeel/src/money.ts:1-2`; WhatsApp itself is not built).

Not built, so nothing to remove: per-user performance reports (only `archiveStats` for the viewer's visible RFQs: `packages/outcome/src/service/archive.ts:114`, `apps/api/src/modules/archive/archive.controller.ts:25-27`, not per user), learning settings, approval of markup, the Managers switch, the partner-protection switch.

---

## 2. What a coordinator must answer between a new RFQ and a sent quotation

Sources: `e2e/specs/journeys.spec.ts` (journeys 1, 2, 3, 5), `journey-support.ts`, `apps/web/components/features/compare/Compare.tsx`, `CoverageDialog.tsx`, `quotation/Quotation.tsx`, `sourcing/Sourcing.tsx`, `packages/intake/src/service/readiness.ts`, `customer-address.ts`, `customer-name.ts`, `packages/sourcing/src/service/sourcing.ts`, `packages/quoting/src/service/compare.ts`.

Assumptions for all three: one lane, one FCL container, Incoterm FOB (customer is the buyer) so the destination charges are not priced and no destination tariff covers them (the browser journeys' case); payment terms switch off (the default); one partner asked; no duplicate hold; no sanctions hit; mail arrived from a verified sender; each click is one button press or tick. Typing is not counted.

### (a) Plain FCL import, known customer, text replies

1. **Claim** (journey 1 presses it, `journeys.spec.ts:132`). The code does not force it (`canEditRfq`, unassigned = any coordinator: `visibility.ts:26`), but the RFQ sits in "Unassigned" and alerts everybody until claimed.
2. Customer address confirm: **0** (verified sender: `customer-address.ts:4-6`; `journeys.spec.ts:137`).
3. Customer name confirm: **0** (a known customer's name is already confirmed; `readiness.ts:49`).
4. Lanes and places: **0** when the mail named them (`readiness.ts:28-41`); +1 per place that is "not confirmed: pick the place".
5. Duplicate hold: **0** unless flagged (`readiness.ts:43`).
6. **Draft the partner requests** ("Ask the partners", `start-sourcing`).
7. **Send** that partner's draft (`sdraft-send`; +1 per extra partner; nothing leaves by itself).
8. Reply to quote: **0** (the reply is read by the worker; text reply needs no click).
9. **Close and compare** (`close-compare`; the code lets Compare run without it: `compare.ts:12` STAGES includes `sourcing`, so this click is not required).
10. **Compare the prices** (`compare-run`).
11. **Choose this option** (`choose`).
12. **Coverage dialog: Yes** ("This rate covers delivery to {place}?", once per quote; no default highlighted when the partner's words are ambiguous).
13. **Tick** "not priced: destination" (`ack-item`).
14. **Choose with this acknowledgement** (`choose-confirm`).
15. **Use this markup** (`margin-use`; the draft is refused until the markup is pressed or typed: `Quotation.tsx:139,195`).
16. **Make the draft** (`quotation-make`).
17. Payment terms: **0** (off; with the switch on it is one select, default from policy).
18. Sanctions: **0** unless a hit (then: read, choose "not the same", write a 10+ character note, submit = 3-4).
19. **Send** the quotation (`draft-send`).

**Total: 12 clicks** (claim, ask, send, close, compare, choose, coverage, tick, confirm-ack, markup, make, send). Required by the code: 10 (claim and close are optional). With a destination tariff covering the destination: 10 as journeyed, 8 required (no tick, no acknowledgement).

### (b) New customer (mail from an unknown company, verified sender)

Same as (a) plus:
- **Confirm the customer name** ("Customer name not confirmed", `name-ok`; `journeys.spec.ts:136`; required before a quotation: `readiness.ts:49`). **+1**
- If the mail came by forward, a plain request from inside, or an unverified sender: **Confirm the customer address** (`address-ok`; the quotation is refused without it: journey 3 `:241-247`). **+1**
- If the customer match is ambiguous: "Pick the customer" **+1** (`readiness.ts:42`).

**Total: 13 clicks** (verified sender, journey 1's path); **14** by forward or inside request; 15 with a customer pick. The new customer's payment terms (switch on): no extra click, but a select to read.

### (c) A reply that is only a scanned image

Same as (a) plus:
- **Confirm the figures** read from the image (`image-confirm`, `Sourcing.tsx:584-598`): the price cannot be chosen until then (`journeys.spec.ts:322-323`). **+1** (more if a figure is wrong: edit the fields first, not counted).
- The coverage dialog is still asked (the image reader never fills coverage; it is always a person's answer).

**Total: 13 clicks** for a known customer, **14** for a new one (journey 5's path). If it is the customer's request that is an image (not the partner's reply): add **Confirm** of the fields read from the image before partners can be asked (`readiness.ts:45`), +1.

### What could be merged into one review screen without losing a check

Each check below stays an explicit person's answer; only the separate button presses go.

1. **"Check the request" (before asking partners):** customer name and customer address in ONE confirmation (today two separate buttons for a new or inside RFQ), places, duplicate decision, and the image-read fields of the customer's request. One "Looks right, ask the partners" button that also makes the drafts. Saves 1 click for a new customer, 1-2 for an inside request, 1 for a customer image.
2. **"Compare" opens by itself:** "Close and compare" plus "Compare the prices" become one step (the comparison is rebuilt when the page opens or when "Compare again" is pressed). No check is lost: the person still chooses. Saves 2.
3. **"Review the price" (one screen for choose, coverage, not-priced, image figures and markup):** lists the chosen option with, on the same screen: the coverage question and the partner's own sentence (a Yes/No the person must answer; nothing pre-selected when the sentence is ambiguous), each not-priced component as a tick, the image figures with their edit fields and Confirm, the cost, the suggested markup with its preview, and (switch on) the payment-terms select. One button, "Make the quotation draft at {markup}%", counts as the markup confirmation because the figure is printed on it. Replaces: choose, coverage Yes, tick, "Choose with this acknowledgement", "Use this markup", "Make the draft", and the image Confirm. Saves 4 for (a) and (b), 5 for (c).
4. **Not merged:** Send of the partner request and Send of the quotation (the person reads the draft: decision 5), and the sanctions review (a decision with a note).

Estimated totals after merging: (a) **7** (claim, ask+drafts, send, choose option, one review-and-draft button, send; plus the answers inside the review screen), (b) **8**, (c) **8**. These are design estimates, not measured.

---

## 3. Other things built that conflict with, or are not covered by, DECISIONS.md

| # | What is built | Where | Verdict |
|---|---|---|---|
| 1 | "Not read as RFQs" lists mail with NO sign of being an RFQ (details below) | `packages/intake/src/service/inbound.ts:124-126,295`; `packages/intake/src/read/triage.ts:27-40`; `apps/api/src/modules/triage/triage.controller.ts:32-47`; `IgnoredList.tsx` | **conflict** (decision 13) |
| 2 | Owner sees counts of colleagues' ignored mail; Owner sees and acts on colleagues' cards; stale-card alert to the Owner | see 1a | **conflict** (role definition of Sales coordinator; decision 13) |
| 3 | RFQ visibility setting `all`, Owner sees all, Aqeel `scope: all`, board "All" | see 1a | **conflict** (decision 12) |
| 4 | Aqeel is on by default (`aqeel_enabled boolean NOT NULL DEFAULT true`) | `packages/db/migrations/0027_aqeel.sql:4` | **conflict** (decision 2: optional features are switches, off by default). Payment terms (`0001_spot.sql:117`), coordinators-may-clear (:125), mfa-required (:128), mail-via-gateway (:130) are off by default: consistent. Aqeel itself is decision 11, so only the default needs a ruling. |
| 5 | Only two roles; no Manager, no Admin; Owner does technical setup (team, mailboxes, domains, sanctions lists, caps) | `permissions.ts:7,30-44` | **conflict** (decision 3 and the definitions) |
| 6 | Credit-limit warning on the quotation (never blocks; not on the PDF or mail); customer credit limit, currency, note and review date fields | `packages/quoting/src/quotation/terms.ts:90-119`; `Quotation.tsx:72,85-92`; `packages/intake/src/service/customer-terms.ts:6-35`; `CustomerView.tsx:124,135`; `customers.controller.ts:79,95` | **not covered by a decision** (decision 6 only says credit terms are optional) |
| 7 | Setting that raises the SUGGESTED markup when credit is offered (`credit_cost_pct_per_30`, points added per 30 days; the person still confirms) | `settings.controller.ts:44`; `Quotation.tsx:135-137,182`; `0001_spot.sql:121` | **not covered by a decision** |
| 8 | Company's blocked-country list for sanctions: a route or party country on it opens a review; empty by default | `settings.controller.ts:36`; `packages/sanctions/src/service/screen.ts:67`; `sanctions.controller.ts:52` | **not covered by a decision** (it is in SPOT-PLAN's 3 Dec sanctions decision, not in DECISIONS.md) |
| 9 | Sanctions screening and review as a whole (lists, parties, hit review with a 10-character note, send blocked, age warning, "not screened" line) | `packages/sanctions/*`; `send.controller.ts:63-70` | **not covered by a decision** |
| 10 | Hand-over sheet (PDF and CSV) on a Won RFQ | `apps/api/src/modules/outcome/outcome.controller.ts:7,72-96`; `journeys.spec.ts:170-173` | Consistent with decision 1 ("hand-over documents for operations and accounts"); whether this sheet is the document intended is [unverified]. |
| 11 | Booking confirmation to the chosen partner | no code found (searched `booking confirm` in apps and packages) | **decision 1 not yet built** (a gap, not a conflict) |
| 12 | Partner protection document (decision 16) and Managers (decision 3) | no code found | **not built** |
| 13 | Learning from reviews (decision 15) | no code found; `docs/plans/LEARNING.md` does not exist | **not built; the file the decision cites is missing** |
| 14 | WhatsApp (decision 11) | no webhook or `WA_*` code found; END-CHECKLIST phase 10 says "not built yet" | **not built** |
| 15 | Allot by email to the common mailbox (decision 4) | `packages/intake/src/read/allot.ts`, `inside.ts` | Built; supervisor identity rule not checked [unverified] |
| 16 | Reassign any RFQ by the Owner; lane/assignment rules in Settings; audit log page; Aqeel usage per person; place aliases; working hours and holidays | see 1c | **not covered by a decision** (and the Owner parts conflict with the Owner definition) |
| 17 | Owner "Pass on" of any RFQ and Aqeel pass-on card | `rfq.ts:111-116`, `cards.ts:60` | **conflict** with the Owner definition for the Owner part; coordinator part is covered |
| 18 | Start reading look-back: API accepts 0, 1, 3 or 7 days; UI select | `apps/api/src/modules/mailbox/mailbox.controller.ts:93-95`; `MailboxesView.tsx:57,85` | Consistent with decision 14 (0 = none). |

### Item 1 in detail: what "Not read as RFQs" lists today, and the exact signs

The list is every `inbound_ledger` row with `outcome = 'noise'` in the last 14 days, own-mailbox rows only for personal mailboxes (`triage.controller.ts:40-43`, `mail-access.ts:13`), searchable. A row gets `noise` in exactly three places:

1. **Our own mail** (sender equals the mailbox's own address): `inbound.ts:124`. Sign of an RFQ: none.
2. **Automatic or bulk mail**: a sender matching `no-reply|donotreply|mailer-daemon|postmaster|notifications@` (`triage.ts:31,36`), or the words unsubscribe, newsletter, out of office, automatic reply, auto-reply, delivery status notification, undeliverable (and the Arabic equivalents) in the subject or the first 4,000 characters (`triage.ts:32,37`): `inbound.ts:125-126`. Sign of an RFQ: none.
3. **"not an enquiry (...)"**: `inbound.ts:295`. Reached only when the rules read "no shipping words" (`enquiry.ts:218`, `looksLikeEnquiry` false) AND `mightBeEnquiry` is null (`triage.ts:51-70`): no Arabic shipping word, no mostly-non-Latin text, no route-and-cargo, no "please quote / rfq / price for" together with a place or cargo word. Then a card is made instead only if the mail has an unreadable attachment/image, or came from an outside person to the **common** mailbox, or from a known customer contact or partner into a **personal** mailbox (`inbound.ts:283-292`). **Everything else is listed**, including offers and bills (`inbound.ts:284`: `isOfferOrBill` skips the card rules and falls to noise).

So the list is, by construction, the mail with NO sign of being an RFQ: ordinary mail of any kind to a personal mailbox from anyone not a known customer or partner, bills and offers, automatic mail, and the user's own sent mail. Its only "sign" is the absence of RFQ words. Decision 13 asks for the opposite (only mail with a real chance). The ledger rows (sender, subject, time, reason) are written for all mail by design ("none is dropped", `inbound.ts:17`); decision 13 means the list and the display must be filtered, and arguably that ordinary mail should not be written with sender and subject at all [owner to decide]. Related: cards labelled `probably_not_rfq` (`inbound.ts:288,292`) are shown to a person although they have no sign of an RFQ other than the sender being known or writing to the common mailbox [owner to decide whether decision 13 covers them].

### What the owner must decide

1. Remove, as the definitions require: Owner sees/acts on colleagues' cards, stale-card alert, ignored-mail counts, Owner sees all RFQs and works RFQs (edit, send, claim, pass on, reassign), the "all" setting and scope. Confirm, and say who gets the stale-card and "nobody has claimed it" alerts (coordinator who owns the mailbox; for the common mailbox: whom).
2. What replaces the Owner's "reassign": nothing, a supervisor allotting by email only, or a Manager?
3. Decision 13: what is the rule for being listed (suggest: a route or a cargo word or an ask-for-price, i.e. `mightBeEnquiry` true but the reader failed), and whether ordinary mail is stored with sender and subject at all.
4. Place the settings no definition covers: working days/hours/holidays, place aliases, assignment rules, FX age and entry, volumetric divisor, RFQ wait, quote currency, audit log, Aqeel usage per person, the blocked-country list, the credit-limit warning, the credit-cost markup setting.
5. May the Owner clear a sanctions hit, or only named reviewers?
6. Aqeel on by default: keep or switch off by default (decision 2)?
7. Accept the merged review flow in part 2 (12/13/13 clicks now; about 7/8/8).
8. Create `docs/plans/LEARNING.md` (decision 15 cites it) and say where booking confirmation, partner protection, Managers and the Admin role fit in the build rounds.
