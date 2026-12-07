# Cargo facts by rules: a blind set of 30 English enquiries (round 2.0)

7 Dec 2026. The 30 mails (`docs/records/blind-drafts/cargo-facts-blind-30.json`, cb01 to cb30) were written by a general-purpose agent told not to open any code, test or fixture (the project's own blind-set writer agent could not be spawned in this session: **the "written without sight of the rules" guarantee is by instruction, not by the permission hook**; the agent reported it opened nothing in the repo). The rules (`readCargoFacts`, `packages/intake/src/read/cargo-facts.ts`) were run once; the comparison script (`tools/scripts/cargo-blind-report.ts`) was run twice (the first run read the result shape wrongly and was corrected); the rules were not touched between the two runs and nothing was tuned afterwards. Since round 2.0 the score is pinned by the eval `cargo-facts-blind` (`evals/cargo.eval.ts`, 55/81, a regression floor) runs.

| Fact | Stated in the set | Caught | Missed | Wrong | False positives |
|---|---|---|---|---|---|
| Piece size | 20 | 20 | 0 | 0 | 0 |
| Piece weight | 20 | 6 | 14 | 0 | 0 |
| Stackable | 18 | 14 | 2 | 2 | 0 |
| Dangerous goods (UN, class) | 10 | 10 | 0 | 0 | 0 |
| Temperature | 13 | 5 | 5 | 3 | 2 |
| **Total** | **81** | **55 (68%)** | 21 | 5 | 2 |

What the misses and errors are (per mail in the script's output):
- **Piece weight, 14 missed of 20:** the rules read a weight as one piece's only when the sentence says each, per piece, a piece weighs or heaviest piece; customers also write "weigh 750 kg" after a count, "the unit is about 1.2 t" and similar.
- **Temperature:** a stated figure with a reefer word ("Reefer FCL fruit", "5 degrees") is read as the mode "chilled" instead of the figure; "-18C" with "frozen" is read as "frozen" without the figure; 5 missed; **2 false positives**: "not DG and not hazardous / no reefer" style sentences produced "controlled" or "chilled".
- **Stackable, 2 wrong (a real defect):** "Stackable: NO." was read as stackable = true (cb28), and a sentence about a unit that cannot be stacked was read as true (cb30). The flag would then be missing when the customer said not stackable.
- **Traps held:** a total weight, a size in a signature, "Class A", dates and phone numbers were not read as facts (no false piece size or weight); no dangerous-goods false positives.
Decision (batch 2, round 2.0): cargo facts stay read by rules; no model reading yet. These misses and the two defects (stackable "NO" read as true; "not reefer" read as chilled) are for a later rules round; they were not fixed here, by the order (report only).
