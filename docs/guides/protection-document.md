---
screen: Partner protection document
path: /settings/protection, /system/protection
who: The Owner uploads and replaces the document (/settings/protection). The Admin switches the step on and chooses when coordinators are asked (/system/protection). Everyone else gets the plain not-found page.
updated: 2026-12-08
---

# Partner protection document

Verified against the code on 2026-12-08.

## What this screen is for

An optional step before a booking. The company has one document that a partner signs before the first booking (a protection document). The Owner uploads it once. The Admin decides whether coordinators are asked about it and for which cases. On a won RFQ a coordinator can then send it to the partner before the booking confirmation, in the RFQ pane in the Inbox on the step **Protection document** (see the guide "Booking").

## What you can do here

1. **Upload the document (the Owner).** Open **Partner protection document** in the menu. Press **Upload the document** and choose a PDF (not larger than 10 MB). Spot says "Saved". It goes to a partner exactly as it is: Spot does not read it, so it must not name a customer; a file name that names a customer is refused. Until there is a document, coordinators cannot send one.
2. **Replace the document (the Owner).** Press **Replace the document** and choose the new PDF. The new version becomes current; **Earlier versions** lists the older ones with who uploaded each and when. A draft that was written with an older version cannot be sent until the coordinator presses **Bring it up to date**.
3. **Switch the step on (the Admin).** Open **Partner protection document** under System set-up in the menu. Turn on **Ask about the protection document**. It is off until the Admin turns it on. When it is on, tick **When to ask**: **New customers** and **Existing customers booked with a new partner**. A coordinator is asked only in a ticked case.
4. **If the Admin has not switched it on,** the Owner's page says "The Admin has not switched this on yet." and nobody is asked.

## What Spot never does here

- It never sends the document by itself: a coordinator reads the draft and presses Send.
- It never reads the document or the partner's signed reply.
- It never lets a coordinator skip it without a reason; where a manager exists the manager approves the skip.

## Things people ask

**Who can upload the document?** Only the Owner.

**Why are coordinators not asked?** The Admin has not switched it on, or the case does not apply, or no document has been uploaded yet.

**Can I delete an old version?** No. A replaced version stays in the list.

## Related screens

Booking, System set-up, Policy, Manager's approval

<!-- verified against: apps/web/components/features/settings/ProtectionDocument.tsx, ProtectionSwitch.tsx, app/(app)/settings/protection/page.tsx, app/(app)/system/[section]/page.tsx; docs/records/rounds/ROUND-2.3.md -->
