---
screen: Margins
path: Set the price (in the RFQ pane), Margins (on a customer's page), My default margin (Account)
who: A coordinator sets and sees their own margins; a manager approves the margin of each quotation when there is one. The Owner and the Admin have no margin page.
updated: 2026-12-13
---

# Margins

## What this is for

Spot adds a **margin on cost** to the price you pay a partner to get the price you quote the customer. The number is a percent **of the cost**, not of the selling price. You decide it on every quotation, and Spot only suggests a starting figure. There is no page of margin rules any more, and the Owner no longer sets a default or a minimum.

Worked example: a margin on cost of 12% on a cost of 1,000.00 gives a selling price of 1,120.00. The profit is 120.00, which is 10.71% of the selling price. Wherever a margin is typed or confirmed, Spot shows this: the selling price, the profit and the profit as a share of the selling price.

## Where the suggested margin comes from

On **Set the price**, after the partners have replied, Spot shows **Suggested margin** with where it comes from. It looks in this order and uses the first it finds, for the coordinator who holds the RFQ:

1. your last quote to this customer on this lane (same mode, from and to);
2. your last quote to this customer, on any lane;
3. your default margin (**My default margin (%)** on Account);
4. the company default, only for a company where the Owner set one before this change;
5. nothing: then you type the margin.

It is only a suggestion. You press **Use this margin** or type one; nothing is applied by itself. Your own memory is never used for another coordinator's RFQ, and nobody else's memory is used for yours.

## What you can do

1. **Set your default margin.** On Account, **My default margin (%)**, a number from 0 up to (not including) 100, or empty for none. Press **Save**. Only people who work RFQs see it.
2. **Let Spot remember.** When you **send** a quotation, Spot remembers the margin you quoted for that customer and lane. A draft, or a quotation waiting for approval, remembers nothing.
3. **See, change or remove what is remembered.** Open a customer (Customers, then the customer's name) and read the **Margins** card: each lane (from, to and mode), the margin on cost and when it was set. Type another number and press **Save** (it then reads "Typed by you"), or press **Remove**. You see only your own entries; nobody else, not a manager, the Owner or the Admin, sees them.
4. **A manager approves each quotation.** When the company has Managers switched on and you have a manager, the margin of every quotation needs your manager's approval before it can be sent (see Approvals). With no manager there is no approval.

## What Spot never does here

- It never applies a margin by itself: the person confirms it on the quotation.
- The quotation and the mail to the customer never show the cost, the margin or the profit. Only you (and your manager) see them, in the RFQ pane.
- It never warns about a minimum margin: there is no company minimum any more.

## Things people ask

**Is 12% the share of the selling price?** No. It is 12% of the cost. The profit as a share of the selling price is the smaller number shown beside it (10.71%).

**Why does a 20% margin show 16.67%?** Profit of 200.00 on a selling price of 1,200.00 is 16.67% of the selling price.

**Where did the Markup rules page go?** It is gone. Each coordinator now has their own default margin and the margins remembered per customer and lane.

**Why is there no suggested margin?** Nothing is remembered for this customer, you have no default margin, and the company has none. Type the margin.

## Related screens

The RFQ pane (Compare prices, Set the price), Customers, Account, Approvals.

<!-- verified against: apps/web/components/features/compare/MarkupNote.tsx, components/features/customers/CustomerMargins.tsx, components/features/account/AccountView.tsx, components/features/quotation/Quotation.tsx; packages/quoting/src/margin/suggest.ts, memory.ts, price.ts; apps/api/src/modules/quotation/margins.controller.ts -->
