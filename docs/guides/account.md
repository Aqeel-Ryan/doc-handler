---
screen: Account
path: /account
who: Everyone signed in, for their own account only.
updated: 2026-12-13
---

# Account

Verified against the code on 2026-12-13 (round 7.4).

## What this screen is for

Your own details: your name, language and handle, your default margin (people who work RFQs), your password, and two-step sign-in. You open it from the menu on your name at the bottom of the left menu.

## What you can do here

1. **Change your name, language or handle.** Under "About you" (your email and role are shown and cannot be changed here) edit **Your name**, choose **Language** (English or العربية) and **Handle** (a short name used to pass an RFQ to you; lower case letters, numbers, dot, dash or underscore, up to 31 characters), then press **Save**. The screen switches language at once.
2. **Change your password.** Under "Password" type **Current password** and **New password** (at least 10 characters) and press **Change password**. You see "Password changed".
3. **Turn on two-step sign-in (optional).** It is off until you turn it on; nobody has to, the Admin and the Owner included (decision 76).
   1. Under "Two-step sign-in" type **Your password (to start)** and press **Set up two-step sign-in**.
   2. In your authenticator app, add an account and type in the key shown (or paste the whole address shown if the app asks for one).
   3. Type the 6-digit code the app shows and press **Turn on**.
   4. Spot shows recovery codes once: "Save these recovery codes somewhere safe. Each works once if you lose your phone. They are not shown again." Press **I have saved them**.
4. **Turn it off.** When it is on, the box says "On" and how many recovery codes are left. Type **Password (to turn it off)** and **Current code or a recovery code**, then press **Turn off**. If your company requires two-step sign-in, you see "Your company requires two-step sign-in, so it cannot be turned off." instead.
5. **Switch language.** Besides the Language box here, the menu on your name has a language button (see the guide "Language switch").
6. **Sign out.** From the same menu.
7. **Set your default margin (people who work RFQs).** Under "My default margin" type **My default margin (%)**, a number from 0 up to (not including) 100, or leave it empty, and press **Save**. It is the margin on cost Spot suggests on **Set the price** when nothing is remembered for the customer. You still confirm the margin on every quotation (see [margins.md](margins.md)).
8. **Open your weekly LCL list.** People who write mail see the link **My weekly LCL list** on this page, but only after Spot has asked them about it (the first time they make a quotation for an LCL RFQ). It opens the page "My weekly LCL list" (see that guide).

## What Spot never does here

- It never lets you change your email or role (the Admin changes role on Team).
- It never shows the recovery codes again after you press "I have saved them".
- It never turns two-step sign-in off without your password and a code.

## Things people ask

**Do I have to set up two-step sign-in?** No. It is your own choice, unless your company switched on the requirement for everyone (then this page says so).

**What app do I need?** Any authenticator app that takes a key or an address (a time-based 6-digit code).

**When is the code asked?** Each time you sign in, after your password.

**How many recovery codes do I get?** Ten, each usable once.

**My company requires it and I have not set it up.** The Account page says "Your company requires two-step sign-in. Set it up to carry on." Use the steps above.

**Why does my language change but a draft stays in the other language?** Drafts have their own language, chosen on the draft or by the customer's setting; your screen language does not change them.

**What is my handle for?** Colleagues can name you by handle in a mail to hand an RFQ to you.

## Related screens

Sign in, Team, Policy, Language switch, My weekly LCL list.

<!-- verified against: apps/web/app/(app)/account/page.tsx, components/features/account/AccountView.tsx; apps/api/src/modules/auth/auth.controller.ts; packages/access/src/team.ts (updateProfile, HANDLE_RE), mfa.ts (RECOVERY_CODE_COUNT), auth.ts (MIN_PASSWORD) -->
