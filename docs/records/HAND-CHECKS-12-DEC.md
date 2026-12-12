# What to try by hand, 12 Dec 2026 (W14)

Checked against DECISIONS.md. Only the changes made in this session; the design pass for Admin, Manager and Owner has its own lists in `docs/records/DESIGN-ROLES.md`.

## 1. A mail opens full screen only when it has the action pane (commit c80679d)
1. Sign in as a coordinator, open /inbox.
2. Click an ordinary mail (an invoice, a newsletter). **Expect:** it opens in the normal inbox: folder pane, mail list and reading pane all stay; no "Back to the list" button.
3. Click a mail marked as an RFQ (or a Possible RFQ, a partner reply, or an RFQ chat). **Expect:** the big-screen view with the list narrowed and the action pane on the right, and "Back to the list" shown.
4. Press "Back to the list". **Expect:** the normal inbox.
5. On a phone-width window an opened mail still takes the screen, as before.

## 2. Pictures from the internet load when a mail is opened (commit ed0d56f, owner ruling)
1. Open a mail with a logo or a newsletter picture. **Expect:** the pictures show at once; no "N pictures were not loaded" note and no "Show images" button.
2. Open the same mail in its own window (Shift+Enter). **Expect:** the same.
3. A picture sent inside the mail (a signature logo) should also show. It depends on the Graph Content-ID fix of commit dc76317, which is not yet confirmed on the live mailbox: if such a picture is missing, tell me which mailbox it was.
4. Note for the owner: a sender can now see that the mail was opened.

## 3. Cost numbers (no screen)
`docs/records/UNIT-ECONOMICS.md` and `.csv`. Check the assumptions marked `assumed` (reply mix, partners asked, response rate, Aqeel use, seats) against what your coordinators really do, and change them in `tools/scripts/lib/unit-economics-report.ts`; `pnpm exec tsx tools/scripts/unit-economics.ts report` rebuilds both files.
