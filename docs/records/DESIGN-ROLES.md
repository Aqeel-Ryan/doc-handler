# Design pass: Admin, Manager and Owner screens (12 Dec 2026)

Design only. Checked against DECISIONS.md: no route, permission, check, text, data or step changed.

## What the new design is
Learned from the coordinator screens (commit 41e58ad, `globals.css` "Shared surface treatment" block): the stronger page ground on `main` (teal and sand glow over the ground colour), glass edges on cards and tables, tinted table heads, 13px button corners, hairline separators under page heads, a full-width reading area. The cards, tables, buttons and fields were already shared by every role through the global classes, so most screens already carried it. The part only the coordinator screens had was the page ground and the table-head, separator and width treatment of `/inbox` and `/rfqs`.

## (a) Screen list
Design status before this pass: yes = fully the shared language; partly = shared cards/tables but not the page ground / table heads / separators; no = none.

| Route | File | Role(s) | Was | Now |
|---|---|---|---|---|
| /team | app/(app)/team/page.tsx | Admin | partly | yes |
| /mailboxes | app/(app)/mailboxes/page.tsx | Admin (also coordinator) | partly | yes (Admin) |
| /system/[section] (domains, integrations, whatsapp, security, caps, protection) | app/(app)/system/[section]/page.tsx | Admin | partly | yes |
| /settings/sanctions (Sanctions lists) | app/(app)/settings/sanctions/page.tsx | Admin, Owner (coordinator reads) | partly | yes |
| /audit | app/(app)/audit/page.tsx | Admin, Owner | partly | yes |
| /setup | app/(app)/setup/page.tsx | Admin, Owner (redirect otherwise) | partly | yes |
| /policy | app/(app)/policy/page.tsx | Owner | partly | yes |
| /reports | app/(app)/reports/page.tsx | Owner | partly | yes |
| /customers, /customers/[id] | app/(app)/customers/... | Owner (also coordinator) | partly | yes (Owner) |
| /margin-rules | app/(app)/margin-rules/page.tsx | Owner (also coordinator) | partly | yes (Owner) |
| /destination-tariff | app/(app)/destination-tariff/page.tsx | Owner (also coordinator) | partly | yes (Owner) |
| /settings/email-templates | app/(app)/settings/email-templates/page.tsx | Owner | partly | yes |
| /settings/protection | app/(app)/settings/protection/page.tsx | Owner | partly | yes |
| /settings/learning | app/(app)/settings/learning/page.tsx | Owner (also coordinator) | partly | yes (Owner) |
| /approvals | app/(app)/approvals/page.tsx | Manager | partly | yes |
| /archive | app/(app)/archive/page.tsx | Manager (also coordinator) | partly | yes (Manager) |
| /rfqs, /rfqs/[id] | app/(app)/rfqs/... | Manager (also coordinator) | yes (rfqs list); partly ([id]) | yes |
| /alerts, /account | app/(app)/alerts, account | all roles | partly | yes |
| /design | app/(app)/design/page.tsx | any signed-in | partly | yes |
| /settings, /partners, /rate-sheets, /exchange-rates, /rfqs/new, /inbox, /account/footer, /account/lcl-digest, /account/choices | | coordinator (Owner also coordinator) | yes, not touched | not touched |

## (b) Files changed, per role
The change is shared by the three roles through one switch, so it is the same two files for each:
- `apps/web/app/(app)/layout.tsx`: one attribute, `data-design="staff"` on `<main>`, set only when the person does not work RFQs (Admin, Manager, Owner not marked also a coordinator).
- `apps/web/app/globals.css`: one appended block, every selector starting `main[data-design="staff"]` (page ground gradient, wider reading area, hairline under page head and section headers, tinted table heads, 13px small buttons, glass edge on rule rows, drafts, step cards, alert rows, role box, note box).
- Admin: both files (every Admin screen above). Manager: both (Approvals, Archive, RFQ page). Owner: both (every Owner screen above).
- No component, wording, route or guard file changed. Total: 2 files.

## (c) Check from the git diff that only presentation changed
`git diff --stat` for these two files: layout.tsx 1 line changed (the `<main>` opening tag gains `data-design`), globals.css only added lines (appended block, no existing line removed or edited). Kinds of lines: CSS declarations (background, border, padding, box-shadow, max-inline-size, border-radius) and one JSX attribute. No import, prop, handler, fetch, guard, text, `data-testid` or `aria-*` touched. One non-style-looking line to flag: the attribute value reads `worksRfqs(me.user)`, a function already imported and used in that file for the badge; it only picks the attribute, it gates nothing. Gates: web `tsc --noEmit` exit 0; `vitest apps/web/test/design.unit.test.ts` 26 of 26 passed. Browser specs not run (not asked to start the stack; they test behaviour, none changed).

## (d) Left unchanged, with the reason
- Coordinator screens (inbox, rfqs list as the coordinator sees it, new RFQ, partners, rate sheets, exchange rates, account pages): the new block is scoped away from them by the attribute.
- An Owner marked also a coordinator: gets the coordinator look everywhere (the attribute is off), so the Owner screens look like the coordinator's for that person. Choice: no look change for any coordinator-working person.
- Inline `style={{ margin: 0 }}` and width inline styles in TeamView, MailboxesView, ConsentPanel: left as they are; moving them to classes touches component markup that tests read, with no look gain.
- Nothing needed a change in function; no screen was skipped for that reason.

## (e) Owner hand-check list
Scope for all three: the page ground should now show a soft teal glow top left and warm glow bottom right; each page head has a thin line under it; table headers have a faint teal tint; wide pages (Audit, Reports, Approvals) use more of the width. The rail, text and buttons are in the same places.

### Admin
Sign in as the Admin.
1. Team: new look as above. Invite someone (name, email, role, Invite): the one-time link box still appears. Switch someone's active toggle off and on: the note about open RFQs shows. Change a handle: Save still works.
2. Mailboxes: list shows address and status only, no mail. Connect form still shows server, port, encryption in one row.
3. Domains, Integrations, WhatsApp, Security, Caps, Partner protection document (rail group Set-up): change one value on Caps, Save, reload: the value stays. Nothing else moved.
4. Sanctions lists: lists and their age show; Admin loads lists, no reviewer controls.
5. Audit log: rows newest first, security entries only; page uses the wider width.
6. Open `/inbox` by hand: still the plain not-found page.

### Manager
Sign in as the Manager.
1. Approvals (home): board with the same rows; open one and approve or decline as before; the buttons look rounder.
2. Archive: filters and rows read-only; Reopen is not offered unless it was before.
3. Open an RFQ from a row: read-only page with the same sections.
4. Alerts (bell): list and unread marks as before.
5. `/policy`, `/team`: still not-found.

### Owner
Sign in as the Owner (not marked also a coordinator; for an Owner marked also a coordinator nothing should look different, check that too).
1. Reports: tables and figures the same, headers tinted; Export still downloads.
2. Policy: change working days or markup, Save, reload: kept. Assignment rules rows have a soft edge.
3. Customers, then one customer: standing terms editable as before.
4. Markup rules and Destination tariff: edit a row, Save: kept.
5. Email templates, Partner protection document, Sanctions reviewers: open, change nothing or save once; text and controls unchanged.
6. Audit log: business entries only.
7. `/team`: still not-found for the Owner.
