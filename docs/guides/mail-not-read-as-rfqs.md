---
screen: Mail not read as RFQs
path: /triage/ignored
who: Coordinators (and an Owner the Admin marked as also a coordinator). Common-mailbox rows are the coordinators'; rows of a personal mailbox are that person's only. Nobody else sees them or a count of them. It is not in the left menu: it is linked from the bottom of "Mail that needs a person".
updated: 2026-12-04
---

# Mail not read as RFQs

Verified against the code on 2026-12-04.

## What this screen is for

The safety net for mail Spot decided was not a request: automatic mail, invoices and mail with no shipping words. You can check what was set aside in the last 14 days and, if Spot was wrong, make an RFQ from it. Nothing is deleted. A row leaves the list after 14 days.

## What you can do here

1. **Look through the list.** Each row shows the sender, the subject, when it arrived and **Why:** (the reason Spot wrote down, shown as written). Only these details are shown, never the mail text. The list holds at most 200 rows, newest first.
2. **Search.** Type in the box "Search sender, subject or reason". The list updates a moment after you stop typing. With nothing found you see "No mail matches that search."; with an empty list "No mail has been set aside in the last 14 days."
3. **Make an RFQ from it.** Press **Make an RFQ from it** on a row. Spot fetches the mail again from the mailbox (it is never stored), reads it, creates the RFQ and opens it. The RFQ is yours.
4. **If the button is greyed out** you see "The mailbox copy is not available, so use the New RFQ form." Enter the request with New RFQ instead.

## What Spot never does here

- It never shows or keeps the mail text on this screen.
- It never deletes the mail or the row (rows only age out of the 14-day list).
- It never replies to the sender and sends nothing.
- It does not list mail that needs a person; those are cards on "Mail that needs a person".

## Things people ask

**Why is an invoice or a rate offer here?** A plain invoice or partner rate circular is treated as noise. If it also asked for a quote it would have become an RFQ or a card instead.

**Can I see the mail?** Not on this screen. Open it in your own mailbox.

**How long do rows stay?** 14 days from when Spot took the mail in.

**What if Make an RFQ from it fails?** A message says why, for example that no RFQ could be made, or that the mailbox no longer has the mail.

**Does everyone see the same list?** No. The coordinators see the common mailbox's rows. Rows from a personal mailbox are seen by that person only, and only they can make an RFQ from them. Nobody else sees a row or how many there are: not the Owner, a manager or the Admin.

**Where do I find this screen?** Open Mail that needs a person (from the banner on the RFQs board, or the address /triage) and use the link at the bottom.

## Related screens

Mail that needs a person, RFQs, New RFQ, Mailboxes.

<!-- verified against: apps/web/app/(app)/triage/ignored/page.tsx, components/features/triage/IgnoredList.tsx; apps/api/src/modules/triage/triage.controller.ts (ignored, makeFromIgnored); packages/intake/src/service/inbound.ts (makeRfqFromNoise); docs/plans/SPOT-PLAN.md -->
