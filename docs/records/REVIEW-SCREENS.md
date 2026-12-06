# Review screens (decision 23): S2 to S5

Built 2026-12-06. Two screens that compose the existing components; no component logic was merged or rewritten.

- `/rfqs/<id>/check` "Check the request": customer pick, name, address, image fields, readiness (places, equipment, duplicate hold), lanes, ONE button "Looks right, ask the partners", then the partner drafts.
- `/rfqs/<id>/price` "Review the price": name and address (the quotation cannot go without them), partner replies and image figures, comparison with choose / coverage / not-priced, sanctions, markup and draft, approval.
- `apps/web/lib/review.ts` `reviewAction`: the ONE function for confirm, correct and reject. It takes field, value shown, value confirmed, where the shown value came from. It stores nothing; `onReview` is the empty hook for the review log (next round). Wired so far: customer pick, name, address, duplicate release, image fields, "Looks right". NOT yet wired: choose / coverage / not-priced in the comparison, sanctions clearing, partner image figures (they still call their own routes).
- `nextStep()` points at the screens (`/check`, `/price`). The old RFQ page stays reachable; its duplicate entry points are not yet removed.

## Click count (three cases of docs/records/DRIFT-AUDIT.md section 2)

| Case | Before | After (built) | Estimate if merges 2 and 3 were built |
|---|---|---|---|
| (a) plain FCL, known customer, text replies | 12 | 12 | 7 |
| (b) new customer | 13 | 13 | 8 |
| (c) reply is a scanned image | 13 | 13 | 8 |

Composition alone saves no click: "Looks right" replaces "Ask the partners" one for one, name and address confirm are still separate buttons, compare still needs Close and Compare. [verified] by the steps of journeys 1, 3, 5, which count the same presses.
