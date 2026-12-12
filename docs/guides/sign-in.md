---
screen: Sign in
path: /sign-in (a new person first uses /invite/<token>)
who: Everyone with an account. No role is needed to sign in; the page shows before you are signed in.
updated: 2026-12-13
---

# Sign in and two-step sign-in

Verified against the code on 2026-12-13 (round 7.4).

## What this screen is for

Signing in with your email and password and, if you turned on two-step sign-in, a code from your authenticator app. This guide also covers the invite page a new person opens first. Setting up or turning off two-step sign-in is on the Account screen.

## What you can do here

1. **Sign in.** Type **Your email** and **Password** (the **Show** button reveals the password) and press **Sign in**. You land on your home (the Inbox for a coordinator, **Approvals** for a manager), or on the page you were trying to reach.
2. **Give your second step.** If two-step sign-in is on for you, a second box appears: "Open your authenticator app and enter the 6-digit code for MARSA Spot. Lost your phone? Use one of your recovery codes instead." Type the code in **Code** and press **Sign in**. A recovery code works once.
3. **Accept an invite (new people).** Open the one-time link you were sent: for a new company's first Admin it is the link MARSA arranged for the Admin's address; for everyone else, the link emailed to your address after the Admin invited you on Team (only if the system email is not set up does the Admin pass the link on by hand). The guide "Sign up" has the details. You see "You are invited", the company, your email and your role. Type **Your name**, choose a password (at least 10 characters, the field says "A long password you will remember") and press **Create my account**. You are signed in at once. If the page says "This link does not work", the link was used, cancelled or has run out; ask for a new one (the Admin, or for the first Admin, MARSA).
4. **Sign out.** Open the menu on your name at the bottom of the left menu and press **Sign out**.

## What Spot never does here

- It never says whether the email or the password was wrong: the message is one sentence, "Email or password is incorrect.", also for an unknown or turned-off account.
- It never says whether an email address has an account: Forgot password? answers the same sentence for every address.
- It never emails you anything but a one-time link and one plain sentence: no company name, no RFQ, no customer.
- It does not let you in with only a password when two-step sign-in is on.
- It does not keep you signed in forever: a session ends after 12 hours of inactivity or 7 days in all.

## Things people ask

**I get "Wait ... then try again", or "Too many tries on this account from new places".** After a few wrong passwords from your own place Spot makes you wait, and the wait grows; only that place waits. Nobody can lock you out of your account by guessing at your address: when many wrong passwords come from places your account has never signed in from, Spot goes into a guarded state for 30 minutes and lets those new places try only ten times an hour in all. Sign in from a browser you have used before (it keeps a cookie after a full sign-in) or from a place you have used, or wait. If you are an Admin or an Owner and cannot get in at all, ask the person who runs the server to run the reset (see Owner lock-out in the setup checklist). The second step is closed only to the place that gets five codes wrong; your own browser is not held by other people's wrong codes. You are told in the app, once, when someone tried, and when you sign in from a new place. The Admin can also open Team and press **Clear sign-in limits** beside a person: it clears that person's waits, the guarded state and the counters at once (it does not remove the browsers they have used before), and it is recorded in the audit log. An Admin who is shut out themselves asks another Admin or uses the server reset.

**The code is not accepted.** Check your phone's clock and use the newest 6-digit code. The code step must be finished within about 5 minutes of the password step, else you start again.

**I lost my phone.** Use one of the recovery codes you saved when you turned two-step sign-in on. Each works once. If you have none left and you are a coordinator or a manager, your Admin opens Team, presses **Reset two-step sign-in** beside your name and gives their own password (and a code from their own authenticator if they use one); you are signed out and can set it up again. An Admin or an Owner with no codes left asks the person who runs the server to reset it.

**I forgot my password.** (The guide "Forgot password" has the details.) Press **Forgot password?** under the sign-in form (every role, an Admin and an Owner too), type your email and press **Send me a link**. The page always says "If that address has an account, we have sent a link to it. It works once and expires in 30 minutes.", whether or not the address has an account. Open the link, choose a new password (at least 10 characters) and sign in. The reset signs you out everywhere and does NOT switch off two-step sign-in: if you use it, you still give the code. A new request cancels the earlier link, and asking too often for one address stops sending (the page still answers the same). If the page says password reset by email is not set up, the person who runs your company's Spot setup must help. A person of a company whose access has closed gets the same plain sentence as at sign-in.

**Can I change my password?** Yes, on Account, with your current password. The new one needs at least 10 characters.

**Sign-in says my company's access has ended and the account is closed.** The company's access period ended more than 30 days ago (decision 74). Nothing is deleted; contact MARSA. During the 30 days after the end date you can still sign in and look at your RFQs, and the Owner can export the company's data, but nothing can be created or sent (see the guide "The operator console").

**Who requires two-step sign-in?** Nobody does by default. It is off until you switch it on yourself, on Account, and you can switch it off again with a code. The Admin of a company may choose to ask everyone for it on System set-up, Security; that choice is off unless they make it.

## Related screens

Sign up, Forgot password, Account, Team, System set-up, The operator console.

<!-- verified against: apps/web/app/(auth)/sign-in/page.tsx, components/features/auth/SignInForm.tsx, AcceptInviteForm.tsx, PasswordInput.tsx, app/(auth)/invite/[token]/page.tsx, middleware.ts; packages/access/src/auth.ts (limits, SIGN_IN_FAILED), mfa.ts, signin-throttle.ts -->
