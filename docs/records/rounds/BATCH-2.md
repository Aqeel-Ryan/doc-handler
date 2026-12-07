# Batch 2 report (7 Dec 2026)

Rounds 2.0 to 2.4 are committed on `main` (reports `ROUND-2.0.md` to `ROUND-2.4.md` in this folder). Decisions 53 to 57 were added first. Each round had a fresh read-only review agent (W3); every blocking finding was fixed and re-reviewed before its commit; one pipeline run per commit (earlier failed runs are noted in the round reports). Pipeline at the last commit (`3ac72d6`): unit 2410 tests (155 files), the Arabic gate (missing-string test) 8, evals OK, db 133 files 1391 tests, browser 392 passed 5 skipped (English: every spec; Arabic: the short check of 9 main-screen specs; the browser stage runs in about 5 minutes, was about 8).

## Each round in five lines
- **2.0 Follow-ups.** The pipeline applies decision 52 (English full suite, short Arabic check, missing-string gate); the coverage carry has the partner in its key; unambiguous non-ISO currency names are read as their code (one table, listed; `$`, "dollar", "dirham" and the other ambiguous words stay with a person); a truck count is never assumed; the hand-entered price form starts with the company's quote currency and the unit and cover unselected; one volumetric-divisor source; cargo facts by rules measured on a blind set of 30: 55 of 81 caught (68%), pinned as an eval. Review blocked one live "one truck" path: fixed.
- **2.1 Pricing.** The credit-cost uplift is gone; payment terms and credit days start unselected (decision 55); the mark is "Lowest price" (57); "Valid until" starts at the partner's validity and is empty when none (56; the 7-day setting retired); blocked countries editor; the lockout of `LOCKOUT-PROPOSAL.md` built (no account-wide lock, a known-device cookie, an attack state with a shared budget, production refuses to start without the proxy secret, Admin "Clear sign-in limits"). Review blocked two points (pre-selected credit days; a leftover second-step account lock): fixed.
- **2.2 Revised quotation (53).** A customer change opens a revision; a new numbered version through Review the price and Send with every check; the earlier version stays valid until the new one is sent, then "replaced by version n", still openable; the mail and PDF say it replaces the earlier one; outcomes go to the latest version; a customer's answer naming a replaced version goes to a person. Case (d) measured for real: 6. No blocking finding.
- **2.3 After Won.** `AFTER-WON.md` reconciled with decisions 1 to 57; the protection document step, the booking confirmation draft, two hand-over documents, "Passed on by me", choices 1 to 3 with their consumers. Review blocked two points in the customer-name exception for the booking block (whole lines were stripped; a mail-sourced party skipped the checks): fixed and narrowed.
- **2.4 Recording run.** 333 live calls, USD 0.107, three attempts; no case that passed before fails; one new miss listed (g-en-10); the baseline accepted by the round's rule; the switch stop-gap removed. No blocking finding.

## Stops and why
- **No W4 stop.** One judgment call to see: round 2.4's accept rule allows a new case to be "listed with the reason for me to accept"; I read that as permitting the baseline to be accepted with one listed new miss, although the aqeel-answer score then fell from 98.9% to 98.4% (`evals/BASELINE.json` can be restored from the commit before `3ac72d6` if you reject it).
- The project's own blind-set writer agent could not be spawned in this session (it is not in the available agents), so the cargo blind set was written by a general-purpose agent told to read nothing: its blindness is by instruction, not by the permission hook.

## Scoreboard (replay, no live cost, `main` at 3ac72d6)
sorter A 40/40, B 40/40, C 39/40, D 38/40; enquiry 82/82; mail-classify 7/7; plain-request 1/1 and 10/10; customer-answer 40/40; mood-read 29/29; partner-quote 57/57; partner-quote-fresh 9/29 (31%); partner-quote-heldout pending (no score); vision-read 141/167 fields (84.4%); cargo-facts-blind 55/81 (new, pinned); aqeel-plan 132/133 (99.2%); aqeel-answer 120/122 (98.4%); aqeel-polish 20/20.

## Click count (one basis: the claim counts until it is gone; `click-count.spec.ts`)
| Case | Before (batch 1) | After (batch 2) |
|---|---|---|
| (a) plain, known customer, text replies | 7 | 7 |
| (b) new customer | 8 | 8 |
| (c) reply is a scanned image | 8 | 8 |
| (d) customer revises after the first quotation | 6 (test-only set-up) | **6, measured for real** |

## Model spend
Batch 2 live calls: **333, USD 0.107** (cap 600 calls or USD 2.00). The cargo blind set and the evals cost nothing (rules and replay).

## Open for the owner (full list: `docs/records/REVIEW-LATER.md`; the OWNER DECISION rows)
1. **A plain "yes" with no thread headers after version 2 replaced version 1** is accepted against the latest version when choice 3 is "record as won" (suggested: accept automatically only when the thread names the latest version).
2. The **older quote reader still reads a bare `$` or "dollar" as USD and a bare "dirham" as AED** (a price reading; the new alias table never does): keep or remove?
3. **Clear sign-in limits is Admin only** (the Owner has no `team.manage`); the lockout's accepted residual risks.
4. **Choice 3 now defaults to "ask me first"** (a plain yes no longer records Won by itself): visible to everyone.
5. The **accounts hand-over document** prints the selling price and the partner payables (profit is one subtraction away; the plan said no margin figures); the **booking confirmation names the shipper and consignee** (one narrow exception to the no-customer-in-partner-text check).
6. DECISIONS.md wording: the Owner role definition still lists "quote validity" (retired setting); the "Passed on by me" accepted-details line.
7. The **cargo rules defects** found by the blind set ("Stackable: NO." read as true; "not reefer" read as chilled; piece weight caught 6 of 20): a rules round; `docs/records/CARGO-BLIND-30.md`.
8. The **other default quantities** of the charge lines (containers, kg, pallets, a cbm minimum of 1) are listed, not changed.
9. Round 2.4: g-en-10 listed; five reworded guide questions (the real "What does Lowest price mean?" is untested); orphaned planner cassettes can be deleted.
10. Not built, by the orders: reminders for won RFQs, linking a partner mail to a won RFQ, Send all for booking drafts, mailing the hand-over documents, a booking chip on the board.
11. Manual: `LEARNING_KEY` for the real host (END-CHECKLIST 1.4b); `INTERNAL_PROXY_SECRET` of 24 characters or more in the API and the web service (END-CHECKLIST 1.4); the Owner uploads the protection document (END-CHECKLIST 10.1); the Arabic of every new string is AI-written and needs native review.

Checked against DECISIONS.md: decisions 53 to 57 are added and built (53 revised quotation, 54 no credit uplift, 55 terms picked by the coordinator, 56 validity from the partner, 57 Lowest price); 16 (protection document), 20, 21, 22, 38, 43/44, 45, 47, 51, 52 met; nothing is sent by itself; no mail text stored or read by a model that decisions 13 and 33 forbid; nothing about price is learned, carried or suggested; no enquiry or mail prompt or schema changed. No stop was needed; the judgment calls are listed above.
