---
screen: Forgot password
path: /forgot-password, and /reset-password/<token> from the emailed link
who: Everyone with an account, whatever the role. No sign-in is needed.
updated: 2026-12-13
---

# Forgot password

Verified against the code on 2026-12-13 (round 7.4, second pass).

## What this screen is for

Choosing a new password when you cannot remember the old one. Spot emails a one-time link to your address; the link opens a page where you choose the new password. It works for every role, an Admin and an Owner too. (MARSA's operator is the one exception: that account is reset on the server.)

## What you can do here

1. **Ask for a link.** On the sign-in page press **Forgot password?** under the form. Type **Your email** and press **Send me a link**. If the box is empty the page says "Enter your email address."
2. **Read the answer.** The page always says: "If that address has an account, we have sent a link to it. It works once and expires in 30 minutes." It says the same for an address with no account, so nobody can use the page to find out who has an account. **Back to sign in** returns you.
3. **Open the link in the mail.** The mail is one sentence ("Open this link to choose a new password for your MARSA Spot account. It works once and expires in 30 minutes.") and the link. It is in your language setting (English or Arabic). It never names the company.
4. **Choose the new password.** The page is Choose a new password: type it in **New password** (at least 10 characters) and press **Save the new password**. A password that is too short is refused and the link is not used up, so you can type another.
5. **Sign in.** The page says "Your password is changed. You were signed out everywhere. Sign in with the new password." Press **Go to sign in**. The reset does not sign you in.
6. **If the link does not work.** The page says "This link does not work. It may have been used or it has run out. Ask for a new one on the sign-in page." Press **Ask for a new link** and start again.

## What Spot never does here

- It never says whether an address has an account: same words, every time.
- It never removes two-step sign-in. If you use it, you still give the code at the next sign-in; losing your phone is a separate matter (see the guide "Sign in").
- It never lets a link be used twice, or after 30 minutes. A newer request cancels the earlier link.
- It never lets a link be used by someone else for another person's account: the link belongs to the person it was made for.
- It never emails anything but the one sentence and the link.

## Things people ask

**No mail arrived.** Look in the spam folder. Spot sends at most 3 links an hour for one address (and a limited number from one place); beyond that the page still gives the same answer but sends nothing, so wait an hour. The address must be an active person's: a turned-off person gets no link. Ask your Admin if you are still stuck.

**The page says password reset by email is not set up.** This server has no system email address configured (the same message is given for every address). The page says: "Ask the person who runs your company's MARSA Spot." They must set up the system email (END-CHECKLIST 1.4f).

**What does a company whose access has closed see?** A person of a company whose access closed more than 30 days after its end gets the same answer on the page, but no mail is sent, and an old link says the access has closed. A company whose access has only ended (read only) can still reset.

**Does resetting clear a sign-in wait?** No. The waits after wrong passwords stay (see the guide "Sign in"); the Admin can clear them on Team.

**Does it sign out my other devices?** Yes: everywhere, and the browsers Spot remembered for you are forgotten.

**I lost my phone as well.** The reset does not help with two-step sign-in. Use a recovery code; with none left, a coordinator or manager asks the Admin to press **Reset two-step sign-in** on Team.

## Related screens

Sign in, Account, Team, Sign up.

<!-- verified against: apps/web/app/(auth)/forgot-password/page.tsx, app/(auth)/reset-password/[token]/page.tsx, components/features/auth/ForgotPasswordForm.tsx, ResetPasswordForm.tsx, SignInForm.tsx; apps/api/src/modules/auth/auth.controller.ts (forgot-password, reset-password); packages/access/src/account-mail.ts (RESET_MINUTES, limits, requestPasswordReset, resetPassword); packages/kernel/src/system-mail.ts -->
