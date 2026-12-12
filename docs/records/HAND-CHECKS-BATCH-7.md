# What to try by hand, batch 7 (W14)

Checked against DECISIONS.md. One section per round, steps and what you should see. Sign in with the real mailbox where a step says "real mail".

## Round 7.0 (tidy up, and the three things you reported)

**A. The step's name on the pane is not a button any more.**
1. Open /inbox, click a mail that is an RFQ, so the pane opens on the right on "Check the request".
2. **Expect:** the step's name at the top of the pane is plain text (no hover effect, nothing happens on click). "Confirm request details" is untouched and still does what decision 23 says.
3. Click "Previous steps" and open an earlier step. **Expect:** the current step's name is now a button, and it takes you back.

**B. The RFQ page uses the width of the window.**
1. In the pane, click "Details and timeline". **Expect:** the same page as RFQs → click the RFQ: sidebar on the left, the cards use the whole width (no blank column on the right on a wide window), nothing cut off.
2. Leave the page: the "← RFQs" link at the top, or "RFQs" or "Inbox" in the sidebar. **Expect:** both work. If the sidebar is missing on your screen, tell me your window width and your role, because I could not make that happen here (the spec `rfq-page-from-pane.spec.ts` opens it from the pane and from the RFQs list and finds the same frame).

**C. Pictures in the mail's own window.** Open a mail with a picture, then press Shift+Enter (or "Open in a new window"). **Expect:** the picture shows there too (before, the page's own policy blocked it in that window).

**D. The "Possible RFQ" tag.** In the full list, a mail the sorter is unsure about carries the "Possible RFQ" mark. Press the "RFQ mail" chip: the same mail is still listed with the mark, beside confirmed RFQs.
