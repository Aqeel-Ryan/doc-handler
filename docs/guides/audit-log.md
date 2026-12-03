---
screen: Audit log
path: /audit
who: Owner only. It is listed in the left menu under Settings for the Owner. A coordinator does not see it and gets the plain "not found" page at the address.
updated: 2026-12-03
---

# Audit log

Verified against the code on 2026-12-03.

## What this screen is for

A record of who changed what, and when, newest first: for example changes to settings, people, mailboxes, partners, customers and RFQs. It is for the Owner to check history.

## What you can do here

1. **Read the table.** Columns are **When** (date and time in UTC, year first, 24-hour), **Who** and **What**. "What" shows the kind of action and the thing it touched, for example "settings.changed (settings)". It is a short code, not a sentence.
2. **Go further back.** The server returns 200 entries at a time and the address can carry a `before` number; the screen has no "older" button yet.

If nothing has been recorded you see "Nothing recorded yet."

## What Spot never does here

- It never lets anyone edit or delete a row.
- It never shows the mail text or the details of what changed, only who, when and the action.
- It never shows this screen to a coordinator.

## Things people ask

**Who can see it?** Only the Owner.

**Why are the entries hard to read?** Each line is the action code and the thing it applies to; nicer wording is not built yet.

**How do I see older entries?** The screen shows only the newest 200.

**What is recorded?** Actions Spot writes to the audit trail, such as settings changes, domains and holidays, invites and role changes, mailbox connection and reading, customer renames, RFQ edits, name confirmations and released holds, partner changes and imports.

**Is a timeline on an RFQ the same?** No. The timeline on the RFQ page is that one RFQ's story; the audit log covers the whole company.

## Related screens

Settings, Team, The RFQ page.

<!-- verified against: apps/web/app/(app)/audit/page.tsx, components/layout/Sidebar.tsx (AUDIT for owner); apps/api/src/modules/system/audit.controller.ts; audit() calls in settings, team, mailbox, customers, rfqs, partners controllers/services -->
