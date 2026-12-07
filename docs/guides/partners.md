---
screen: Partners
path: /partners
who: Coordinators read, add, change, switch on or off, and import partners and routes. Nobody else opens it.
updated: 2026-12-08
---

# Partners

Verified against the code on 2026-12-08.

## What this screen is for

The agents, shipping lines, airlines, hauliers and co-loaders you ask for prices, and the routes each one covers. When an RFQ is ready, Spot suggests the partners whose routes fit (see "Partner prices"). The older address /freight-partners simply redirects here.

## What you can do here

1. **Read the list.** Columns: Partner (with contact person), Kind, Routes (the first three, then "n more"), Email addresses, Asked for prices (On or Off) and Edit. Each route chip shows the countries or port codes and the mode, or "Every mode".
2. **Add a partner.** Press **Add a partner**. Fill **Name**, **Email addresses for price requests** (one or more, separated by a space, a comma or a new line), **Kind** (Agent, Shipping line, NVOCC, Airline / GSA, Haulier, Co-loader), **They write in** (English or العربية), **Country (two letters, for example CN)**, **Contact person** and **Notes (only your team sees them)**. Press **Add the partner**. You see "Added. Now say which routes it covers." and the Routes box opens.
3. **Change a partner.** Press **Edit** on its row, change the fields and press **Save**. **Close** hides the form.
4. **Switch a partner on or off.** Use the switch in **Asked for prices**. Off means Spot does not suggest it and it cannot be asked on an RFQ.
5. **Add a route.** In "Routes of {name}" choose **How it moves** (Every mode, or one of the five modes), **From country (two letters)**, optional **From port code (optional, for example CNSHA)**, **To country (two letters)**, optional **To port code (optional, for example QAHMD)**, then **Add the route**. Leave a port code empty to cover the whole country. A port code must exist and lie in that country. The same route twice is refused.
6. **Remove a route.** Press **Remove** beside it.
7. **Import many partners.** In "Add many partners from a file": press **Download the template** (partners-template.csv), fill it in a spreadsheet, save as CSV, then **Choose the file** (or paste the text in **Or paste the file here**). Press **Check the file**: nothing is written yet. You see "The file has N partner(s) in M row(s) that can be imported." and a list of problem lines ("Line 4: ..."), which are left out. If at least one row is good, **Import** appears; press it. The result reads "Done. Partners added: ... Partners updated: ... Routes added: ... Rows left out: ...".

The template columns are: partner, email, kind, country, language, contact, origin_country, origin_port, destination_country, destination_port, mode. Only partner and email are required. A partner on several lines has one line per route. Mode may be FCL, LCL, AIR, FTL, LTL, several joined with a slash (for example FTL/LTL), sea, road, or blank or ALL for every mode. Commas or semicolons both work as column separators.

**Partners are name-checked at import.** Every partner an import adds is screened against your sanctions lists, like a partner added by hand. The result says, for example, "3 partners screened, 1 possible matches: open the review", with a link to Settings > Sanctions lists, where the Owner and the people the Owner named see the list "Open sanctions matches" and decide each one. A partner that already existed is not screened again, and a match you cleared is not asked again.

## What Spot never does here

- It does not send anything to partners from this screen.
- It does not write anything from the file until you press Import.
- It does not delete partners; switch one Off instead.
- It does not change the kind, country, language or contact of an existing partner when an import names it again (only new email addresses are added to it).

## Things people ask

**Why isn't my partner suggested on an RFQ?** It must be On, have a route from the lane's origin country to its destination country, name the same port if the route names one, and cover the lane's mode (or Every mode). A partner that serves the two countries but not the mode or port appears under "Nearly fit".

**Can two partners have the same name?** No: "Another partner already has that name."

**Can I use a place name instead of a port code in a route?** Not in the route form: use the code. In an imported file a port name can be read, or it is reported as a problem that asks for the code.

**Is importing the same file twice safe?** Yes. Existing partners are matched by name and nothing is doubled.

**What does a problem line mean?** That row was skipped (for example no partner name, no valid email, an unknown kind or language, a country not recognised, or a place not in the places list). Fix the file and check it again.

**Who can switch a partner Off?** Coordinators.

**What does "Possible duplicate of ..." under a partner's name mean?** Another partner has a nearly identical name, or one of its email addresses is also on this partner. It is only a mark for you to judge; nothing is merged. Press **Not a duplicate** when they are different companies: it is recorded and the pair is not marked again.

## Related screens

Partner prices, The RFQ pane, Settings.

<!-- verified against: apps/web/app/(app)/partners/page.tsx, freight-partners/page.tsx, components/features/partners/PartnersView.tsx, lib/sourcing.ts; apps/api/src/modules/partners/partners.controller.ts; packages/sourcing/src/service/partners.ts (parsePartnerCsv, importPartners, matchPartners, addRoute), csv.ts; packages/access/src/permissions.ts -->
