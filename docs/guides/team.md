---
screen: Team
path: /team
who: Only the Admin. Everyone else gets the plain not-found page.
updated: 2026-12-13
---

# Team

Verified against the code on 2026-12-13 (round 7.4).

## What this screen is for

The people who use Spot. The Admin invites them: Spot emails each person a one-time sign-up link. The Admin also sets roles and handles, marks an Owner as also a coordinator, switches Managers on and gives coordinators their manager, and turns a person off.

## What you can do here

1. **Read the list.** Columns: Name (you are marked "(you)"), Email, Role, Also a coordinator, Manager (only while Managers is on), Handle and Status.
2. **Invite someone.** In "Invite someone" type the **Email**, choose the **Role** (Coordinator, Manager, Owner or Admin; for an Owner a tick "Also a coordinator (works RFQs like one)") and press **Create invite link**. Spot emails the one-time sign-up link to that address and the page says "We emailed the sign-up link to that address. It works once and runs out in 7 days." You are not shown the link. The link registers exactly that address and role; the person cannot change either. An address that already has an account is refused: "Someone already uses that email." A new invite for the same address cancels the earlier one. At most 20 invitations can be made in 10 minutes.
   **When no sender is configured** (the system email is not set up on this server, or the mail server refused the message) the page says "The link could not be emailed (the system email is not set up, or it was refused). Send this link to them yourself. It works once and runs out in 7 days." and shows the link with **Copy link**. Send it yourself, only to that person. This is the only case in which you see a link.
   Two-step sign-in is optional for everyone, whatever the role (each person's own choice, on Account). The first Admin of a company is not made here: MARSA's operator adds the company with the Admin's email address and the Admin is emailed a one-time sign-up link (see the guide "The operator console"); the Admin then invites the Owner, the coordinators and any managers. Known problem: the invite page still says an Admin or an Owner will set up two-step sign-in right after joining; that is old text.
3. **Cancel an invite.** Under "Invites waiting" press **Cancel invite**. The emailed link stops working.
4. **Change a role.** Choose the role in the Role box. A person who holds open RFQs cannot be given a role that does not work RFQs: the person passes them on first, or you turn them off.
5. **Also a coordinator.** The switch on an Owner's row. That Owner then works RFQs under the coordinator rules (their own and the unassigned ones, nobody else's), may be passed RFQs, and still reads only aggregate reports as Owner.
6. **Managers.** The **Managers** card holds the switch (off to start with). While it is on, each coordinator has a **Manager** box: choose a manager or None. A manager reads their coordinators' RFQs, with cost and margin, and approves or declines the margin, the credit terms and skipping the protection document of each quotation; they change nothing else. Switched off, nobody can be given a manager and a manager sees only "Managers are switched off." A manager who is turned off or changes role releases their coordinators.
7. **Set a handle.** Type a short lower-case name in **Handle** and press **Save**. A handle is used to pass an RFQ to a person in an inside mail. Someone else already using it is refused.
8. **Reset someone's two-step sign-in.** Beside a coordinator or a manager who lost their phone and their recovery codes, press **Reset two-step sign-in**. Type **Your password** and, only if you use two-step sign-in yourself, **Your code (if you use two-step sign-in)** from your own authenticator app, then press **Reset their two-step sign-in**. The page says "Two-step sign-in reset. They were signed out and can set it up again." The person is signed out everywhere and signs in with their password alone next time; they set two-step up again on Account if they want it. The button shows only for an active coordinator or manager, never for yourself, an Owner or another Admin (those use their recovery codes, or the server reset). It is recorded in the audit log with your name. Spot sends the person no mail about it.
9. **Turn a person off or on.** Press **Turn off** or **Turn on**. A person who is turned off is signed out everywhere and cannot sign in, and their open RFQs go back to unassigned (any coordinator can claim them). You cannot turn off yourself.

Notes appear when only one Admin or one Owner exists: "Add a second Admin so someone can always get in. Optional."

## What Spot never does here

- It never shows you the sign-up link when it was emailed, and never emails anything but one plain sentence and the link.
- It never lets you reset an Owner's or an Admin's two-step sign-in, or your own.
- It never lets the last active Owner or the last active Admin be demoted or turned off: "The last Owner cannot be changed or turned off." / "The last Admin cannot be changed or turned off."
- It never names a sanctions reviewer: that is the Owner's, on the Sanctions reviewers page.
- It does not delete people; turning off keeps their history.

## Things people ask

**The invited person says the link does not work, or the mail did not come.** The link has been used, cancelled or has run out (7 days), or the company's access has ended. Make a new invite (it replaces the old link). If the mail did not come, ask them to look in the spam folder; if the page showed you a link instead of the note that it was emailed, the system email is not set up and you must hand the link over yourself.

**What does the new person do with the link?** (See also the guide "Sign up".) They see "You are invited" with the company, their email and their role, then type their name and choose a password (at least 10 characters) and press **Create my account**. Two-step sign-in is optional.

**What is a handle for?** Someone inside the company can write a handle in a mail to hand an RFQ to that person. If it matches nobody, or more than one person, the RFQ stays unassigned.

**What is the difference between the four roles?** The coordinator works the RFQs. The manager (optional) reads the RFQs of their coordinators. The Owner sets company policy and reads reports, and sees no RFQ (unless marked also a coordinator). The Admin sets up users, mailboxes, domains, security and caps, and sees no RFQ, price or report. The Admin and the Owner each have a short set of first questions (see the Set up your company guide).

**Can a coordinator see who is turned off?** A coordinator does not open this page; when passing an RFQ on they see only the active coordinators.

## Related screens

Policy, System set-up, Mailboxes, Account, Sign in, Sign up, Forgot password, The operator console, Set up your company.

<!-- verified against: apps/web/app/(app)/team/page.tsx, components/features/team/TeamView.tsx, app/(auth)/invite/[token]/page.tsx; apps/api/src/modules/team/team.controller.ts; packages/access/src/team.ts, auth.ts (INVITE_DAYS, MIN_PASSWORD, createInvite), mfa.ts (resetMfaForUser), account-mail.ts (sendInviteMail); TeamView.tsx (mailed, link, reset-mfa), permissions.ts; packages/intake/src/service/assignment.ts -->
