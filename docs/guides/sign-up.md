---
screen: Sign up (the emailed sign-up link)
path: /invite/<token>
who: A new person with a one-time sign-up link. No account and no sign-in are needed to open it.
updated: 2026-12-13
---

# Sign up with the emailed link

Verified against the code on 2026-12-13 (round 7.4, second pass).

## What this screen is for

A new person opens the link they were emailed and makes their account: a name and a password. The link is made for one email address and one role, so the person does not type either.

## What you can do here

1. **Open the link.** The email says one sentence, "Open this link to set up your MARSA Spot account. It works once and expires in 7 days.", and the link. It does not name the company or the role. The page then says You are invited, Join and the company's name, You are joining as and your email address, and your role (Admin, Owner, Manager or Coordinator) with one line saying what that role does. You cannot change the address or the role.
2. **Type your name and a password.** Type **Your name**, choose a password in **Choose a password** (at least 10 characters; the field says "A long password you will remember"; **Show** reveals it) and press **Create my account**. If a box is empty the page says "Enter your name and choose a password."
3. **You are signed in at once** and land on your home page. You do not sign in again. Two-step sign-in is not asked for here: it is optional and you switch it on yourself on Account (see the guide "Account").
4. **If the page says "This link does not work."** The link was used, cancelled, has run out (7 days), or the company's access has ended. Ask for a new one: ask your company's Admin, who invites you again on Team (the new link replaces the old one); the company's first Admin asks MARSA, who press **Send a fresh sign-up link to the Admin** in the operator console.
5. **If the mail did not arrive.** Look in the spam folder first. The mail comes from the system address of this MARSA Spot, not from a person. Then ask the Admin to invite you again (a second link replaces the first). If the Admin sees the link on screen instead of a note that it was emailed, the system email is not set up on this server: the Admin then sends you the link by hand (see the guide "Team").

## What Spot never does here

- It never lets you choose a different email address or role than the one the link was made for.
- It never lets the link be used twice: after one account is made the link says "This link does not work".
- It never puts the company's name, your role or any RFQ in the email: only the one sentence and the link.
- It never signs you in with a link alone before you have chosen a password.
- It never shows the first Admin's link to MARSA's operator.

## Things people ask

**How long does the link last?** 7 days from the moment it was made. It works once.

**I already have an account with that email.** The Admin cannot invite an address that already has an account here: Team says "Someone already uses that email." If you forgot the password, use **Forgot password?** on the sign-in page (see the guide "Forgot password").

**Can I use the link from my phone?** Yes, the page is an ordinary web page; the link is the secret, so do not forward the mail.

**Is the link ever shown to the Admin?** Only when it could not be emailed (no system email set up on the server, or the mail server refused it). When it was emailed, Team says "We emailed the sign-up link to that address. It works once and runs out in 7 days." and shows no link.

**Why does the page say "This link does not work" for a company that has ended?** A link made before the end of the company's access period is no way back in after it ends. Contact MARSA.

**The mail is in Arabic.** The sign-up mail is sent in English; the page follows your language setting once you have an account.

## Related screens

Sign in, Forgot password, Team, The operator console, Account.

<!-- verified against: apps/web/app/(auth)/invite/[token]/page.tsx, components/features/auth/AcceptInviteForm.tsx, components/features/team/TeamView.tsx (mailed / link), apps/api/src/modules/team/team.controller.ts (invite, emailSent), apps/api/src/modules/auth/auth.controller.ts (invites/:token), packages/access/src/auth.ts (INVITE_DAYS, createInvite, inviteInfo, acceptInvite, createUser), packages/access/src/account-mail.ts (sendInviteMail), packages/kernel/src/system-mail.ts (linkMail) -->
