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
| now: smooth if noisy, flatten light | 100% (181/181) | 100% (181/181) | 100% (181/181) | 100% (181/181) |

## The same pages made much harder on purpose (5 pages)

| Clean-up | tilt 8° | shadow | moderate speckle | heavy speckle | low contrast | tilt+shadow+speckle |
|---|---|---|---|---|---|---|
| as it arrived | 100% (45/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) |
| earlier clean-up | 100% (45/45) | 100% (45/45) | 69% (31/45) | 76% (34/45) | 100% (45/45) | 100% (45/45) |
| now: smooth if noisy, flatten light | 100% (45/45) | 100% (45/45) | 93% (42/45) | 100% (45/45) | 100% (45/45) | 100% (45/45) |

## The scanned synthetic shipment (MRS-4476, 14 pages)

| Clean-up | Facts found |
|---|---|
| as it arrived | 100% (15/15) |
| earlier clean-up | 100% (15/15) |
| now: smooth if noisy, flatten light | 100% (15/15) |

## What this says, and what it does not

- The new default (smooth when the file measures noisy, then flatten the light, then straighten) never did worse than the earlier default and fixed its two failures: speckle (69% and 76% of values read became 93% and 100%).
- On moderate speckle it still reads 93% against 100% for no clean-up at all. On these made-up pages doing nothing is as good as anything; the clean-up is for shadows, tilt and photos, which the made-up pages only imitate.
- An earlier version of this table was measured with the noise check after the light step, which hides speckle, so it never smoothed anything; that is fixed and re-measured. The numbers above are for `PREPROCESS_VERSION` pre-2026-11-19.5, noise threshold 6 ([[docs/records/OCR-NOISE-CALIBRATION]]).
- Synthetic pages only. The first run of the unchanged rows (as it arrived, earlier clean-up) was made before the noise estimate changed; those two ways of reading do not use it.
