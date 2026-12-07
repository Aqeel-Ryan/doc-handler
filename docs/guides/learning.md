---
screen: What Spot has learned
path: /settings/learning
who: The Owner (the list, Revoke, Pause all learning and the switches) and coordinators (the list and Revoke). The Admin and a Manager have no such page.
updated: 2026-12-08
---

# What Spot has learned

Verified against the code on 2026-12-08.

## What this screen is for

Spot learns only from what people confirm. Each entry is one exact phrase (a place as written, a customer name, a partner's own sentence) and what a person settled it as. It is kept for this company only and never leaves it. After 3 agreeing reviews from 2 different requests, with no correction, Spot shows the value already filled in on **Check the request**, marked **Recommended, from 3 earlier reviews**, with an **Edit** button. This page lists what has been learned.

## What you can do here

1. **Read the list.** Each row says the kind (Places, Customer names, Customer picks, Words read from images), what it was learned from (the written words for a place; for every other kind only a short code, never the words a customer wrote), the value, its state (Learning, Recommended, Trusted, Revoked), how often people agreed and corrected it, and when it was last used.
2. **Revoke** an entry (the Owner, and a coordinator who may see it). It stops for good and is written to the audit log. The Admin cannot.
3. **Pause all learning** (the Owner only). While it is on nothing is suggested or applied and no entry changes; reviews are still recorded.
4. **Switch a kind on** (the Owner only; every kind is off until you do). It lets entries of that kind drop the Recommended mark once enough answers given without seeing the value have agreed (20 for places, 30 for customer names and picks, 50 for image words). The count decides, not the time.

## What Spot never does here

- It never suggests a coverage answer, anything about price (the markup, the option, which price, the currency or unit of a partner's quote, a figure, a row of a sheet, a tariff), a sanctions decision, a manager's approval, Send, or a number read from an image. Those are always your answer.
- It never puts a learned entry into a request to a model: entries are applied by Spot itself after reading.
- Nothing is learned from a mail's wording by itself: only from a person's confirmation or correction.

## Things people ask

**What does the mark mean?** The value was filled in from earlier reviews; the button at the bottom of the screen accepts what is shown. Press **Edit** to answer that field yourself: that counts as a correction and the entry starts again.

**Why is a field empty when it was filled before?** About one use in ten Spot leaves the field empty on purpose, so it can check it is still right.

**Does Aqeel's confirm card count?** It is recorded, but it never counts toward learning.

## Related screens

The RFQ pane (Check the request, Compare prices), Policy, Settings.

<!-- verified against: apps/web/app/(app)/settings/learning/page.tsx, components/features/learning/*; apps/api/src/modules/learning/*; packages/kernel/src/learning/* -->
