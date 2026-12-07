# SKIPPED-TESTS: the 5 skipped browser tests of step 3b (follow-up F4)

Written 5 Dec 2026. Source: the last full pipeline output (`pipeline8.txt`, the step 3b run: 471 passed, 5 skipped, 5.3 minutes) and the skip calls in `e2e/specs/`. The earlier step 3a run (`pipeline7.txt`, 9 skipped) was compared line by line. No git was used.

## The 5 skipped tests

All five are **conditional skips**: the test starts, looks at the seeded data, and calls `test.skip(condition, reason)`. None is a `test.fixme` or an unconditional `test.skip`. Each runs once per language (en, ar), so three titles make five skips.

| # | File and line | Title | Language | Skip reason (from the spec) |
|---|---|---|---|---|
| 1 | ~~`e2e/specs/board.spec.ts:58`~~ (gone in round 3.2: the board was replaced by the smart folders; claiming an unassigned RFQ is tested in `rfq-pane.spec.ts` with its own unassigned RFQ, not skipped) | Claim on an unassigned row takes it, and the banner counts it | en | `needs an unassigned RFQ in the seed (mail from the common mailbox)`: skipped when `/rfqs?scope=unassigned&tab=all` shows no row. The Arabic run of the same test passes (run 274), so in the English run no unassigned RFQ was there at that moment: it depends on run order and on what earlier tests claimed. |
| 2 | `e2e/specs/rfq-page.spec.ts:60` | drafts say who they go to, can be edited, and have no Send button yet | en | `the API writes no draft for an RFQ made by the form until the drafting round`: skipped when the RFQ made by the form has no draft card. |
| 3 | `e2e/specs/rfq-page.spec.ts:75` | "send to the requester instead" re-addresses the draft and is recorded on the timeline | en | `needs an RFQ with a requester and a draft in the seed` (also `needs an RFQ` when the board is empty): no seeded RFQ has both a requester and an unsent reply draft. |
| 4 | `e2e/specs/rfq-page.spec.ts:60` | drafts say who they go to, can be edited, and have no Send button yet | ar | the same reason as 2 |
| 5 | `e2e/specs/rfq-page.spec.ts:75` | "send to the requester instead" ... | ar | the same reason as 3 |

Run numbers in the output: 41 (en board), 194 and 195 (en rfq-page), 427 and 428 (ar rfq-page).

## Step 3a (9 skips) to step 3b (5 skips)

The 3a run listed 9. Line by line:

| 3a skip | 3b |
|---|---|
| board.spec.ts "Claim on an unassigned row ..." en | **still skipped** (row 1). The Arabic run passed in both runs. |
| rfq-page.spec.ts "drafts say who they go to ..." en and ar | **still skipped** (rows 2 and 4) |
| rfq-page.spec.ts "send to the requester instead ..." en and ar | **still skipped** (rows 3 and 5) |
| triage.spec.ts "Make an RFQ from it opens the new RFQ" en and ar (2) | **removed with the file** |
| triage.spec.ts "Not for us can be undone for a few seconds: the card comes back" ar | **removed with the file** |
| triage.spec.ts "a card the classifier labelled shows 'Probably not an RFQ' ..." ar | **removed with the file** |

So the drop from 9 to 5 is exactly the **4 skips that lived in `triage.spec.ts`**, which step 3b deleted: nothing was un-skipped and no skip was added. The five that remain are the same five that were skipped in 3a, unchanged.

Why `triage.spec.ts` went (decision 30 and the third-batch ruling): the "Not read as RFQs" list and its cards, "Mail that needs a person", were replaced by the ordinary list with a small "Possible RFQ" mark and a panel with "Make an RFQ from it" and "Not for us". The old file tested the removed screen. The same behaviours are now covered, without skips, by `e2e/specs/inbox-rfq.spec.ts` ("Make an RFQ from it" makes the RFQ and opens it; "Not for us" takes the mark off and offers Undo; the mark: emphasis for a strong one, quiet for "probably not"). `ignored.spec.ts` was deleted in 3b too; it is not among the 9 skips of 3a (it had none in the output), and its Owner-works-RFQs assumption is named in `docs/plans/ROLES.md` item 9.

**Cannot verify beyond the notes:** the original skip calls inside the deleted `triage.spec.ts` and `ignored.spec.ts` (the files are gone and no git was used), so the reason text of the four removed triage skips is not shown here. They are described as conditional in the step notes; the 3a output lists only their titles.

## What to do about the 5 that remain

They are all "the seed has no suitable RFQ" skips, so a test that never runs is not a test. Suggested (for the owner to schedule, not done here): give the seed one unassigned RFQ and one RFQ with a requester and a reply draft, then delete the three `test.skip` lines; or, if the drafting round does not produce a form-made draft, delete test 2/4 and keep only the API-level draft tests. This also belongs on the end-of-project list: a green run with 5 skips must not be read as 5 areas checked.
