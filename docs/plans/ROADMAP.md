# ROADMAP: the order of the rounds (owner, 6 Dec 2026)

Sizes are one developer's days with tests, my estimate [unverified]; provider verification and native Arabic review are outside them. "Recordings" means the live-model recordings (cassettes in `fixtures/llm-cassettes`, keyed on the task name, the instructions, the schema and the text) that the round forces to be made again. A recording costs about USD 0.0004 a call on the model used so far (the whole Aqeel planner, 122 cases, is about USD 0.04); the cap rules of the earlier runs apply.

| # | Round | Size | Depends on | Forces re-recording of |
|---|---|---|---|---|
| 1 | **Review screens** ("Check the request", "Review the price"), decision 23: merged flow of `DRIFT-AUDIT.md` section 2 (about 7, 8, 8 clicks) | built (S1 to S5, then the merge round) | `CHECKS-INVENTORY.md` (15 checks server-enforced) | **Nothing.** |
| 2 | **L1: review log and accuracy report** (`docs/plans/LEARNING.md` section 6) | 5-6 days | 1 (the batch routes call the services; the log goes inside the services) | **Nothing.** It only records. |
| 3 | **After Won** (`docs/plans/AFTER-WON.md`) | 8 days | 1; ask-once choices 1, 2, 3 get their consumers | The **Aqeel planner** only if a tool is added; the choices alone force nothing. |
| 4 | **Pricing rules, blocked countries, credit limit, lockout** | 5 days | 1; decisions 19, 20, 21 | **Nothing**, unless an Aqeel tool reads a rule (then the planner, together with round 3). |
| 5 | **L2: entries, the settings list, Pause, silent measurement, thresholds** | 7-9 days | 2 (needs the log), 3 and 4 done (so the review points are final) | **Nothing.** Nothing is applied. |
| 6 | **Name shielding** (`docs/plans/NAME-SHIELD.md`) | 10 days | 1; the approved pilot (40 calls, cap USD 0.40) | **Everything that sends mail text to a model**: the enquiry reader, the mail classifier, the partner-reply reader, the customer-answer reader, mood, the Aqeel answer and guide tasks, the image readers. |
| 7 | **L3: applying recognition entries and judgement pre-fill** (R1, R2, R4, R8, R12a, R13, R18; R14, R25) | 10-13 days | 5, 6 (applied values must not see real names in a prompt: they never go into one) | **Nothing.** Learned entries are applied by code after the reading and never go into a model prompt. |
| 8 | **L4: the image rule 7 and three-group panel, the one proposed rule (assignment), the tests of section 8** | 10-13 days | 7 | One **new** recording: the second image read (a new model call), not a re-recording of an existing one. |
| 9 | **Outlook add-in** (`docs/plans/OUTLOOK-ADDIN.md`) | 15 days | the sorter and "Possible RFQ", decisions 34 and 42, a Microsoft tenant | **Nothing**, if the add-in only reads. A tool for Aqeel inside Outlook would force the planner. |
| 10 | **WhatsApp** (`docs/plans/WHATSAPP-INBOX.md`, decisions 11, 27, 33) | 15 days | 6, 3, the sorter; Meta account steps (END-CHECKLIST) | The **Aqeel planner and answer tasks**; the enquiry reader only if it reads WhatsApp text with a new instruction. |
| 11 | **Polish and proof** (finishing work only): shortcuts, speed, the full access walk, a restore drill, the last blind sorter set, one blind end-to-end run | 8 days | everything before | **Nothing.** The Aqeel polish feature **stays off**: this round does not switch it on. |

Native Arabic review is a **manual item** (`docs/LATER-ARABIC.md`, `docs/END-CHECKLIST.md`), not a round.

**Learned entries never go into a model prompt.** Code applies them after the reading, so learning (L1 to L4) forces no re-recording of any existing recording. Order of the recordings, to spend the least: do rounds 3 and 4 so that the planner is re-recorded once; do round 6 after the last prompt change before it; do round 10 so that it re-records only what it changes. Every re-recording needs a live key and a stated cap before it starts.
