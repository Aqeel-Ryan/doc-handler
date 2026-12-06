# LEARNING.md reconciled with DECISIONS.md (6 Dec 2026, before round L1)

`docs/plans/LEARNING.md` was written on 5 Dec, before decisions 17 to 42. Conflicts found, and how each was settled (the plan was corrected; each correction is marked **[reconciled]** there):

| # | Decision | What the plan said | Settled as |
|---|---|---|---|
| 1 | 19 (no pricing advice) | R15 markup pre-filled; a margin-rule proposal; R16 option choice pre-filled; R10, R11, R12b (which price, which dotted figure, which row) pre-filled | All five are **logged only**. The margin-rule proposal is removed. Their rows still count in the accuracy report. |
| 2 | 23 (merged screens) | One post of several answers: left open | Each answer's service function writes its own log row, in the same transaction; a refused or rolled-back request writes none. The web and controllers never write the log. |
| 3 | 13 (non-RFQ mail stores nothing) | R5/R6 keyed on the sender address; an "always not for us" rule for a sender | No sender, subject or text of non-RFQ mail in the log. R5/R6 keep only the sign codes. The "always not for us" proposal is removed. |
| 4 | 40 (Possible RFQ) | "Not read as RFQs" list, "Not for us" with a 10-minute undo | R5/R6 re-described for the Possible RFQ card; the shared dismissal in the common mailbox and its 12-hour undo are review points (logged only). |
| 5 | 41 (Link this mail to an RFQ) | not in the plan | New point **R31**: the link action and the partner-reply panel's "Not for us" (logged only; ids and sign codes, no text). |
| 6 | 42 (own mail is plain mail) | not in the plan | Mail the user writes himself is never a review point and never logged. |
| 7 | 18 (ask-once choices) | not in the plan | An ask-once answer is a process choice, not a review of a system answer: not logged as one. |
| 8 | 3 and 17 (roles) | "Roles in the code are owner/coordinator"; report visibility "default" | All four roles exist. The accuracy report goes to the Owner only; a coordinator sees only their own counts; the Admin and the Manager see nothing. |
| 9 | 24 (Aqeel on by default) | Aqeel card clicks (question 8) | Unchanged: logged with `via = aqeel`, not counted toward graduation (the plan's default). |
| 10 | 28 (name shielding) | not in the plan | Learned entries are applied by code after the reading and **never go into a model prompt** (also asked in roadmap correction B3): no model recording is affected. |
| 11 | (rounds) | eight steps, 36 to 46 days | Four rounds L1 to L4 (section 6 of the plan). |
| 12 | 46 (suggested stage) and 15 | Entries were to be only measured in L2 ("nothing is applied yet"); a place word was keyed to its sender context (question 1); the strict thresholds decided graduation to automatic or pre-filled | Decision 46 puts a suggested stage on from day one: after 3 agreeing reviews from 2 RFQs the value is shown filled in, marked recommended, accepted by the screen's own button (logged `accepted_as_shown`, never an unseen agreement). Place words are suggested company-wide; everything else stays tied to its source. The strict thresholds decide only when the mark is dropped, per kind, off until the Owner switches it on. Price, coverage, sanctions, approval, Send and numbers from an image are never suggested. See `docs/records/REVIEW-LOG.md`. |
