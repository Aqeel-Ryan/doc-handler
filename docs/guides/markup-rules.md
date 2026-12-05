---
screen: Markup rules
path: /margin-rules (and "Default markup on cost (%)" in Policy)
who: The Owner reads and changes them; coordinators read the rules they price with. Nobody else opens it.
updated: 2026-12-03
---

# Markup rules

## What this screen is for

Spot adds a **markup on cost** to the price you pay a partner to get the price you quote the customer. The number is a percent **of the cost**, not of the selling price. The rules suggest the number; a person always confirms it on the quotation.

Worked example: a markup on cost of 12% on a cost of 1,000.00 gives a selling price of 1,120.00. The profit is 120.00, which is 10.71% of the selling price (the margin of the sell price). Wherever a markup is typed or confirmed, Spot shows this: the selling price, the margin of the selling price and the profit.

## What you can do here

1. **Read the rules.** Each row says when it applies (mode, from country, to country, customer), the **Markup on cost**, **What it comes to** on a cost of 1,000.00, a note and whether it is On or Off. The first rule that fits an RFQ is the one suggested. If none fits, the company default is suggested.
2. **Add a rule (Owner).** Fill **Markup on cost (%)** (0 to 99.99); under it Spot shows what that comes to. Press **Add the rule**.
3. **Reorder, switch on or off, remove (Owner).**
4. **Set the minimum markup on cost per mode (Owner).** Optional. When the markup on a quotation is below the minimum for its mode, the quotation shows a warning. It never stops anyone. Empty means off.

The company default is **Default markup on cost (%)** in Policy; it shows what it comes to beside it.

## What Spot never does here

- It never applies a markup by itself: the person presses **Use this markup** or types one on the quotation.
- The quotation and the mail to the customer never show the cost, the markup, the margin or the profit. Only you see them, on the RFQ page.
- The names in the database (`margin_pct`) and the permission (`margin.manage`) are unchanged.

## Things people ask

**Is 12% the share of the selling price?** No. It is 12% of the cost. The share of the selling price is the smaller number shown beside it (10.71%).

**Why does a 20% markup show 16.67%?** Profit of 200.00 on a selling price of 1,200.00 is 16.67% of the selling price.

## Related screens

The RFQ page (Compare and choose, Quotation), Policy.

<!-- verified against: apps/web/components/features/compare/MarginRules.tsx, MarkupNote.tsx; packages/quoting/src/margin/price.ts (markupResult), rules.ts, suggest.ts; apps/api/src/modules/compare/compare.controller.ts -->
