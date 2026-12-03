---
screen: Team
path: /team
who: Everyone signed in can read the list of active people. Only the Owner can invite people or change anyone.
updated: 2026-12-03
---

# Team

Verified against the code on 2026-12-03.

## What this screen is for

The people who work RFQs in your company. The Owner invites them with a link (Spot sends no mail), sets roles, handles and sanctions reviewers, and can turn a person off.

## What you can do here

1. **Read the list.** Columns: Name (you are marked "(you)"), Email (Owner only), Role (Owner or Coordinator), Handle, Sanctions reviewer and Status. A coordinator sees only the active people and no email addresses.
2. **Invite someone (Owner only).** In "Invite someone" type the **Email**, choose the **Role** (Coordinator or Owner) and press **Create invite link**. Copy the link with **Copy link** and send it to the person yourself. It works once and runs out in 7 days. The link is shown only now; if you lose it, cancel the invite and make a new one.
3. **Cancel an invite (Owner only).** Under "Invites waiting" press **Cancel invite**.
4. **Change a role (Owner only).** Choose Coordinator or Owner in the Role box of that person.
5. **Set a handle (Owner only).** Type a short lower-case name in **Handle** and press **Save**. A handle is used to pass an RFQ to a person in an inside mail. Someone else already using it is refused.
6. **Name a sanctions reviewer (Owner only).** Use the switch in "Sanctions reviewer". A reviewer may clear a sanctions hit. (Sanctions screens are not built yet.)
7. **Turn a person off or on (Owner only).** Press **Turn off** or **Turn on** beside their status. A person who is turned off is signed out everywhere and cannot sign in. You cannot turn off yourself.

A note appears for the Owner when only one Owner exists: "Add a second Owner so someone can always get in. Optional."

## What Spot never does here

- It never sends the invite by mail; you send the link.
- It never lets the last active Owner be demoted or turned off: "The last Owner cannot be changed or turned off."
- It never lets a coordinator change roles, handles or invites.
- It does not delete people; turning off keeps their history.

## Things people ask

**The invited person says the link does not work.** The link has been used, cancelled or has run out (7 days). Make a new one.

**What does the new person do with the link?** They see "You are invited" with the company, their email and their role, then type their name and choose a password (at least 10 characters) and press **Create my account**. They are signed in and land on RFQs.

**What is a handle for?** Someone inside the company can write a handle in a mail to hand an RFQ to that person. If it matches nobody, or more than one person, the RFQ stays unassigned.

**Can I change a person's email?** Not here.

**What is the difference between Owner and Coordinator?** The Owner sets up the company, the team, the mailboxes and settings, sees every RFQ and can reassign any RFQ. A coordinator works the RFQs: takes them, asks the partners, and (later) sends the quotation.

**Can a coordinator see who is turned off?** No, they see only active people.

## Related screens

Settings, Mailboxes, Account, Sign in.

<!-- verified against: apps/web/app/(app)/team/page.tsx, components/features/team/TeamView.tsx, app/(auth)/invite/[token]/page.tsx; apps/api/src/modules/team/team.controller.ts; packages/access/src/team.ts, auth.ts (INVITE_DAYS, MIN_PASSWORD), permissions.ts; packages/intake/src/service/assignment.ts -->
