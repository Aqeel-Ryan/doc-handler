---
type: record
status: current
summary: "SYNTHETIC ONLY. What image clean-up before OCR is worth: before and after on made-up scans, local OCR only."
tags: [marsa/ocr, marsa/eval]
---
# OCR pre-processing: before and after (synthetic only)

> [!warning] SYNTHETIC ONLY: made-up pages and one made-up scanned shipment, read by the local OCR with no model. This does not say how real phone photos behave; run `pnpm real:eval` on real scans for that ([[docs/END-CHECKLIST]], section F).

Written by `pnpm ocr:ab`. Score = share of the printed values found in what the OCR read.

## The made-up pages, four conditions

| Clean-up | clean | noisy | tilted | blurred |
|---|---|---|---|---|
| as it arrived | 100% (181/181) | 100% (181/181) | 100% (181/181) | 100% (181/181) |
| earlier clean-up | 100% (181/181) | 100% (181/181) | 100% (181/181) | 100% (181/181) |
| the default: read both ways, keep the more confident | 100% (181/181) | 100% (181/181) | 100% (181/181) | 100% (181/181) |
| now: smooth if noisy, flatten light | 100% (181/181) | 100% (181/181) | 100% (181/181) | 100% (181/181) |

## The same pages made much harder on purpose (5 pages)

| Clean-up | tilt 8° | shadow | moderate speckle | heavy speckle | low contrast | tilt+shadow+speckle |
|---|---|---|---|---|---|---|
| as it arrived | 100% (45/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) |
| earlier clean-up | 100% (45/45) | 100% (45/45) | 69% (31/45) | 76% (34/45) | 100% (45/45) | 100% (45/45) |
| the default: read both ways, keep the more confident | 100% (45/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) |
| now: smooth if noisy, flatten light | 100% (45/45) | 100% (45/45) | 93% (42/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) |

## The scanned synthetic shipment (MRS-4476, 14 pages)

| Clean-up | Facts found |
|---|---|
| as it arrived | 100% (15/15) |
| earlier clean-up | 100% (15/15) |
| the default: read both ways, keep the more confident | 100% (15/15) |
| now: smooth if noisy, flatten light | 100% (15/15) |

## The rule, and the result (20 Nov 2026)

Rule: **no case may read below "as it arrived"**. The default now reads every page both ways (the cleaned page and the page as it arrived; the local OCR is free) and keeps the reading with the higher mean word confidence, ties to the page as it arrived. Result: **100% in every one of the 40 cases above** (4 + 6 conditions on the pages, and the scanned shipment), so it is never below doing nothing, and it fixes the speckle cases the clean-up alone lost (moderate speckle 93% becomes 100%).

Which reading won, per page: [[docs/records/OCR-PATH-CHOICE]] (42 recorded pages: the cleaned reading won 22, the page as it arrived 20). In the measuring run itself, 124 page readings: cleaned won 36, as-it-arrived won 88; the cleaned reading won where it smoothed speckle (confidence 0.917 against 0.818 in one case) and lost on clean pages where the extra steps change nothing.

What this does not say: the rule is guaranteed by the choice only as far as the engine's own confidence tracks correctness. On these pages it did in every case; on real photos it may not. The synthetic matrix is the only evidence.
