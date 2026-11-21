---
type: record
status: current
summary: "SYNTHETIC ONLY. How well the emailed air and road enquiry is read (mode, route, pieces, weight, pallets, trucks, urgency) on 14 made-up English and Arabic mails: the rules alone 75/75, the model's recorded answers 71/75."
tags: [marsa/eval, marsa/quotes]
---
# Emailed air and road enquiries: rules and model (synthetic only)

> [!warning] SYNTHETIC ONLY. 14 made-up mails (6 in Arabic; 8 air, 6 road), labels written by the authors with the mails (`fixtures/air-road/set.json`). **The rules were tuned on this very set** after its first run (verified: first run 81%, then fixes for commas before "each", "الشحن الجوي", "one full truck", the Arabic dual "شاحنتين" and word boundaries after Arabic), so the 100% is an upper bound for real mail, not an estimate of it. The model's answers were recorded once the instructions were final and are not tuned. Real mail is the owner's to supply ([[docs/END-CHECKLIST]]).

One point per expected field (mode, origin, destination, weight, pallets, trucks, urgency, and the pieces list as one field).

| Reader | All | English | Arabic |
|---|---|---|---|
| Rules alone | 100% (75/75) | 100% (44/44) | 100% (31/31) |
| Model (Haiku 5.5, recorded) | 95% (71/75) | 95% (42/44) | 94% (29/31) |

Model misses: a crate's weight (air-en-3), a truck count written as the word "one" (road-en-3), and the mode and truck count of "نحتاج شاحنتين" (road-ar-3). **The live path uses the model's answer when it is valid and the rules only when it is not, so on this set the rules read better than the model; merging the two is not built.**

Held by `apps/api/test/air-road-enquiry.unit.test.ts` (replay, no model call) against `fixtures/air-road/baseline.json`. Refresh: `LLM_MODE=record pnpm air-road:eval`, then `UPDATE_BASELINE=1 pnpm air-road:eval`. The emailed-RFQ-to-quote-draft path (English and Arabic) is held by `apps/api/test/rates-air-road.db.test.ts` (hand-worked figures) and the browser journey `inbox.spec.ts` ("an emailed air enquiry becomes a quote").
