# How a coverage reading affects completeness and the "Lowest price" mark (round 3.4, report only; nothing built)

8 Dec 2026. Read from the code (file:line as of round 3.3); the owner asked for a report, not a change.

**Short answer.** Coverage never changes the price or whether a component is priced. It changes one thing: whether the option is **complete** (a `stops_short` reason, `packages/quoting/src/compare/build.ts:145-153`, `compare/coverage.ts:26-48`). Completeness is the gate for being ranked and for the mark (`build.ts:209, 219-227`). The mark is decided when the comparison is built, **before** anyone answers the coverage question, and the answer never changes it. So a reply that stops short but is read as reaching (or read as "not stated") can carry the mark; an honestly read stop-short option is never in the running. `coverage_not_stated` is a warning, not an incomplete reason (`build.ts:190`).

**The question** is asked only when the person CHOOSES an option (`choose-coverage.ts`; `service/compare.ts:183, 201`; `ReviewPrice.tsx:79, 147`), with a pre-answer (`preAnswerOf`, 45-54: not stated → yes; stops short → no; limiting words or another place → no pre-answer). It is skipped when carried (same words answered before on the RFQ) or matched (explicit coverage to the destination plus two independent mails, line 150). A "No" is recorded (`coverage_override`, a `price_stops_short` lane review) but does not block the choice, does not make the option incomplete and adds no exclusion; only a later lane-review answer "one lane is enough" and a new comparison do.

| # | The reply really says | Read as | Before the answer | Question | Outcome | Risk |
|---|---|---|---|---|---|---|
| A | stops short | reaches (door, or covers_to = destination) | complete, ranked, can be Lowest price | pre-answer yes; skipped if matched | marked over honest options; no exclusion; a No does not remove it | **dangerous** |
| B | stops short | not stated | complete, markable, a warning | pre-answer yes | as A | **dangerous** |
| C | stops short, the limit only in a "not included" sentence (model reader) | coverage with no limit (`limitedSaid` checks only the model's coverage phrase, `grounded.ts:214`) | complete, markable, a charge note | yes or none | as A | **dangerous** |
| D | port to port, door wanted, the destination is a port | to: port | complete, markable (`coverage.ts:42-45`; the lane has no door/port field) | yes or none | as A | **dangerous** |
| E | reaches, no destination lines | reaches | our tariff fills the destination (`components.ts:185-200`; `tariffMayFill` computed but unused) | yes | total understated, can be marked | **dangerous (total)** |
| F | reaches | stops short / limited | incomplete, never marked, a review opened | pre-answer no | the mark goes to a dearer option; the acknowledgement adds a wrong "not included" line | safe on price, misleading |
| G | reaches | not stated | complete, markable, a warning | yes | correct | safe |
| H | stops short | stops short | incomplete, never marked | no | correct, exclusion stated | safe |

Other paths: `samePlace` matches subsets both ways (`coverage.ts:12-16`: "Dubai" against "Dubai Industrial City" counts as the same); a person's PATCH of a quote's coverage drops the `limited` flag (the body schema has no `limited`, `sourcing.controller.ts:33, 201`). (Round 3.4 built change D, `keepLimited` in `correctQuote`, and the W3 review reverted it: a person's correction stores what they set; keeping `limited` through it stays a proposal for the owner, below. The helper `keepLimited` in `packages/sourcing/src/quote/coverage.ts` is kept, unused.)

**What protects the person today:** the question at choose time (after the mark); the acknowledgement (only for incomplete options); the quotation's exclusions (only from the acknowledgement); the visible "Where the price stops" column, warnings and the `coverage_override` audit.

**Every dangerous case has one cause:** the mark is decided before the coverage question, and a "No" neither makes the option incomplete nor adds an exclusion. Proposals (not built, for the owner): treat an unanswered coverage question as "unsure" for the mark (no mark on an option whose coverage is unconfirmed, or the mark only after the answer); make a "No" add the `stops_short` reason and the exclusion at once; check limiting words on the whole mail for the model reader too; keep `limited` on a person's coverage correction; use `tariffMayFill`.
