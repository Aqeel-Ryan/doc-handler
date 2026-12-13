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

## Round 7.3

**A. Onboarding for a person who holds both the Admin and the Owner permissions.** Today a login has one role, so no real account holds both; the rule is in the server (`onboardingWhoFor`) and the page, and is proven by unit tests. What you can check by hand: as the Admin, open /setup: 3 questions (mailbox, managers, protection). As the Owner, open /setup: 5 questions (days, currency, markup, payment terms, wait). Neither changed. If you later make one login hold both, /setup shows the 3 Admin questions first, then the 5 Owner questions, each once, one confirm card; saving sets the Admin ones through the System route and the Owner ones through the Policy route, and the notice disappears once both sets are done or skipped.

**B. The three optional reefer fields.** (They were already on the form from round 6.4; this round made them read properly.)
1. New RFQ (or edit an RFQ), mode FCL, container type 40RF. **Expect:** three extra fields: Ventilation (cbm per hour), Humidity (%), Power needed on the road leg, each marked optional.
2. Leave all three empty, give the set temperature and the goods. **Expect:** nothing is held: "Confirm request details" and the partner requests work as for any reefer.
3. Fill them and save. **Expect:** on the lane line of the request (RFQ page and Check the request) they read in words ("Ventilation (cbm per hour): 25, Humidity (%): 60, Power needed on the road leg: yes"), not as field names. The partner request carries the same three lines, only those given.

**C. A shared container (LCL) with a temperature.** Open an RFQ whose mode is LCL and which has a temperature (for example a mail saying "LCL, 3 cbm, keep at 4 C"). **Expect:** a plain note, "A temperature was asked for on a shared (LCL) shipment. Chilled shared containers are uncommon.", with "Ask a colleague" beside it, and no advice. On an FCL request, or an LCL one with no temperature, the note is not there. (Built in round 5.0; checked in code this round, unchanged.)

**D. A reefer, flat rack or open top named in a mail.** Paste or receive these and open the request: "Please quote one 40ft reefer from Shanghai to Jebel Ali, frozen chicken at -18 C", "Please quote 1 x 40FR from Busan to Hamad port", "Please quote an open top 20 from Hamburg to Jeddah". **Expect:** the lane says 40RF / 40FR / 20OT. A reefer with its temperature in the mail asks nothing more about the container; a reefer named with no figure asks for the set temperature. A flat rack or open top is never marked a reefer.

## Round 7.1

Operator console and access period (decisions 73 and 74). Nothing here sends mail. The first steps are the server steps of END-CHECKLIST item 8.0 (the database role `spot_operator`, `OPERATOR_DATABASE_URL`, then the migrations).

**A. Create the operator and sign in with two steps.**
1. On the server run `pnpm operator:create -- --email <your address>`; type a password of 10 or more characters (nothing shows as you type). **Expect:** "Operator <address> created." and no password printed anywhere.
2. Open `/operator/sign-in`. **Expect:** a plain page with "Operator sign-in", not the company's sign-in and no sidebar.
3. Enter the email and password. **Expect:** the first time, a key and an address to put into an authenticator app, and a box for the 6-digit code; nothing is signed in until the code is right. A wrong code says so and does not sign in.
4. Type the right code. **Expect:** the Companies page. Sign out, and sign in again. **Expect:** the password, then the code every time (no way to skip the second step). The same code twice in a row does not work.
5. Open a company's page (for example `/rfqs`) in the same browser. **Expect:** the company's sign-in page: the operator's session is no company session. Sign in as a company person, then open `/operator`. **Expect:** the operator's sign-in page.

**B. Add a company and see only counts.**
1. Add a company: name, country, the Admin's address, start today, end in a year. **Expect with the system email set up:** "Company added" and a line saying the Admin's sign-up link was emailed and is not shown here. **Without it:** a line saying the link was NOT emailed (run `pnpm admin:invite` on the server, or press Send a fresh sign-up link once the email works).
2. Open the list. **Expect:** for each company: name, country, access dates, state, users, mailboxes, RFQs (open, won, lost), last activity, model spend (30 days and all time). **Expect NOT to see anywhere:** an RFQ, a mail, a price, a customer, a partner, a document, or a person's name.
3. Open History. **Expect:** who, what, when, which company for each thing you did, and the sign-ins. It has no edit or delete button, and the database refuses a change.

**C. What each state does to a company (use a test company with a coordinator, an Admin and an Owner).**
1. Active: the company works as before. **Expect:** nothing different.
2. Suspend it (the question asks you to confirm). **Expect for the company's people:** on the next page a line at the top that says access is suspended; they can sign in and open their RFQs; Send, new RFQ, saving any change: refused with the same sentence; the Owner's data export still works; sign-out works. Mailbox reading stops at once (no new mail turns into an RFQ). Lift the suspension. **Expect:** all of it works again.
3. Extend the end date. **Expect:** the new date shows and the history has the line.
4. End access. **Expect:** the same as suspended, with the sentence "Your company's access period has ended...". The list shows "Ended (read only)" and the date it closes (30 days after).
5. A company whose end date was more than 30 days ago (set the dates in a test company to the past through Extend is not possible: use a company added with a short period and wait, or ask the developer to move the date). **Expect:** the right password gets "...the account is closed. Please contact MARSA." and no session; a wrong password gets the usual wrong-password answer. Extend it: people sign in again.
6. **Expect always:** another company is not affected by any of it, and no mail is touched (it stays in the company's own mailbox).

**D. Reminders.** In a test company set the end date 14 days ahead (Extend or Add), then 7, then 1 (the worker runs the reminder pass hourly). **Expect:** the company's Owner and Admin (not the coordinators) each get one notice in the bell at each step ("Your company's access to MARSA Spot ends in 14 days, on <date>..."), one per step, not repeated. Nothing is emailed yet (round 7.2).

**E. Two things to look at with a critical eye.** (1) The operator list shows the Admin's email address as the operator typed it: is that all right to show? (2) A company in its read-only period can still open the live inbox view of its own mailbox (the mail stays in their mailbox; MARSA's reading of it stops): say if you want the live view stopped as well.


## Two-step sign-in (owner ruling, 13 Dec; decision 76)
1. Sign in as an Admin or an Owner who had no two-step set up. **Expect:** you reach the whole app; nothing forces you to Account.
2. Account → turn two-step on (password, scan, confirm with a code; save the recovery codes). Sign out and in. **Expect:** the code box appears.
3. Account → turn it off with a code. **Expect:** it works for an Admin and an Owner too (it used to refuse); the next sign-in asks for the password only.
4. Settings → the company switch "require two-step for everyone" stays off unless the Admin turns it on.
5. The operator sign-in (/operator/sign-in) still always asks for the code.

## Round 7.4 (the guides)
Aqeel answers "how do I" questions from `docs/guides/` only. To check that they match the product, open Aqeel (a coordinator or the Owner; the Admin can ask too) and ask these five. Each answer should come from the new or changed guide and use the screen's own button names. A real model call is made for each question (the answer is worded by the model), so it costs a few cents. Where the answer shows an old name (Show images, Looks right, ask the partners, the RFQ board, a mailbox drop-down, "the smart folders Won and Passed on by me", "two-step is required of the Admin") that guide still has a stale sentence: write down the question and the sentence.
1. **"What questions does the Admin answer when setting up a company?"** Expect three: the common mailbox address, whether managers are used, the partner protection document; each has "Not sure, leave it off"; nothing is saved until "Confirm and save"; "Skip for now" is allowed; the Owner has five (days, currency, markup, payment terms, wait). Source: `setup.md`.
2. **"Where are my won RFQs, and what is the Passed on by me tab?"** Expect the page RFQs with four tabs (Ongoing, Won, Lost, Passed on by me), 50 to a page, Claim on an unassigned row; not a smart folder. Source: `rfqs.md`.
3. **"What does Confirm request details do, and who do I ask next?"** Expect: it saves the answers and records the confirmation, writes no drafts, sends nothing; the next step Ask the partners is where partners are ticked and "Draft the requests" is pressed; every Send is your own press. Source: `check-and-price.md`, `partner-prices.md`.
4. **"A customer wants a 40 foot reefer. What do I have to fill in, and which partners come first?"** Expect: the set temperature (and the cargo) before partners can be asked; ventilation, humidity and power on the road leg are optional; partners marked "Can handle it" come first, then "Not known", then "Cannot handle it"; nobody is ticked for you. Source: `reefer-and-capabilities.md`.
5. **"What happens when our company's access period ends?"** Expect: an alert in the bell 14, 7 and 1 days before for the Owner and the Admin; from the end date 30 days of looking and exporting only (Owner's export on Reports), nothing created or sent, no mail read; then sign-in refused; only MARSA's operator can extend. Source: `operator-console.md`, `alerts.md`.
Also read once, without Aqeel: `docs/FIRST-DAY.md` from the top. It should start with the operator adding the company, then the Admin's sign-up link (emailed when the system email is set up, printed on the server with `pnpm admin:invite` when it is not), then the first questions.
Known and listed: the System set-up page and the invite page still say two-step sign-in is required of the Admin and the Owner (the guides say what decision 76 and the code do and add a "Known problem" line); the sign-up and forgot-password guides are not written yet (round 7.2).

## Round 7.2 (system email, sign-up links, Forgot password; decision 75)
Do the whole list twice if you can: first WITHOUT the system email (nothing in `.env`), then WITH it (END-CHECKLIST 1.4f: `SYSTEM_MAIL_FROM` and `SYSTEM_MAIL_SMTP_URL`, restart the API and the worker). Use test addresses you can read.

**A. Without a configured sender.**
1. Start the API: **Expect** a one-line warning that SYSTEM_MAIL_FROM and SYSTEM_MAIL_SMTP_URL are not set.
2. Operator console, Add a company. **Expect:** the company is made and the page says the sign-up link was NOT emailed; no link is shown anywhere. `pnpm admin:invite -- --company <id> --admin-email <address>` still prints one on the server.
3. Beside that company press **Send a fresh sign-up link to the Admin**. **Expect:** the plain sentence that the system email is not set up; nothing changes.
4. As an Admin, Team, invite someone. **Expect:** the link is shown to you to hand over, with the sentence that it could not be emailed.
5. Sign-in page, **Forgot password?**, type any address, Send me a link. **Expect:** a plain sentence that password reset by email is not set up (the same for every address).

**B. With the sender configured.**
1. Add a company with an Admin address you can read. **Expect:** "the sign-up link was emailed"; the page shows no link. The mail is ONE plain sentence ("Open this link to set up your MARSA Spot account. It works once and expires in 7 days.") and the link, nothing about the company.
2. Open the link, choose a name and a password. **Expect:** you are the company's Admin and signed in; no two-step set-up is forced. Open the same link again. **Expect:** "This link does not work".
3. Operator console, **Send a fresh sign-up link to the Admin** for a company whose Admin has NOT signed up yet. **Expect:** a second mail to the registered address only; the first link no longer works; the operator never sees a link; History has "Sign-up link emailed to the Admin". Press it for a company whose Admin already signed up. **Expect:** a sentence that the Admin already signed up and can use Forgot password.
4. As the Admin, Team, invite a coordinator (a second address you can read). **Expect:** "We emailed the sign-up link to that address", no link shown. The invited person's link registers exactly that address (the page shows it, and you cannot change it).
5. Sign-in page, **Forgot password?**, your own address. **Expect:** "If that address has an account, we have sent a link to it. It works once and expires in 30 minutes." and one plain mail with a link. Do it again with an address that has NO account. **Expect:** exactly the same words, and no mail.
6. Open the reset link, choose a new password of 10 or more characters. **Expect:** "Your password is changed. You were signed out everywhere." Other signed-in browsers lose their session. Open the link again. **Expect:** "This link does not work".
7. Turn two-step sign-in on for your account (Account), then do 5 and 6 again. **Expect:** after the reset the password step is accepted and the code is STILL asked for. Wait 31 minutes with a fresh link and use it. **Expect:** "This link does not work".
8. Ask for a link four times in an hour for the same address. **Expect:** the page says the same sentence each time; only three mails arrive.
9. An Admin whose company's access has been ended by the operator (read only) can still reset. A company whose access has closed (30 days after the end): the page says the same sentence each time, no mail arrives, and an old link says the access has closed.
10. A coordinator who has two-step on: as the Admin, Team, press **Reset two-step sign-in** beside them, type your own password (and a code if you use two-step yourself). **Expect:** they are signed out and sign in with the password alone next time. The button does not show for an Owner or an Admin.
11. Set an access end date 7 days ahead for a test company (Extend). **Expect:** within an hour of the worker's pass the Owner and the Admin get the bell notice AND one plain mail ("Your MARSA Spot access ends on <date>."), and not a second one at the next pass.
12. Look at the sign-in lockout once: enter a wrong password ten times for one address from one browser. **Expect:** the usual wait; asking for a reset link or resetting the password does not clear it.

**C. Things to look at with a critical eye.** (1) The Arabic of the two mails and of the new screens was written by an AI and is not reviewed. (2) The reset-link answer takes at least 0.4 seconds on purpose, so a registered and an unregistered address cannot be told apart by speed. (3) An Admin who has NOT switched on two-step gives their password alone to reset someone's two-step (decision 76 made two-step optional); is that enough for you?

### Round 7.4, second pass: two more questions for Aqeel (sign-up and forgot password)
Ask Aqeel these in the app (English), after round 7.2 is built. He answers from `docs/guides/sign-up.md`, `docs/guides/forgot-password.md` and the re-written `team.md`.
1. **"I invited a new coordinator but she says the link does not work. What do I do?"** Expect: the link may have been used, cancelled, run out (7 days) or the company's access has ended; invite her again on Team (the new link replaces the old one); look in spam; if you were shown a link instead of the note "We emailed the sign-up link", the system email is not set up and you hand the link over yourself. He must NOT tell you to copy a link as the normal way.
2. **"I forgot my password and I use two-step sign-in. Will the reset turn it off?"** Expect: Forgot password? under the sign-in form, one link valid 30 minutes and once, the same answer for any address; the reset does NOT switch two-step off, she still gives the code; for a lost phone use a recovery code or ask the Admin for Reset two-step sign-in (coordinator or manager only). He must not say there is no password reset.
Optional third: "How do I reset a coordinator's two-step sign-in?" Expect: Team, Reset two-step sign-in beside the name, your own password (and your own code if you use two-step), only for a coordinator or a manager.

## Pane spacing and the first page without a mailbox (owner, 13 Dec)
1. Open /inbox, click an RFQ mail. **Expect:** no "Check the request" label under "Details and timeline" (the amber tag already says it); the header rows have room between them (tag, route, "Assigned to … Pass on", "Details and timeline"); "What Aqeel found", "Confirm request details" and "Details" are apart. Open "Previous steps" and an earlier step: **Expect:** a button for the current step appears there, as the way back.
2. Sign in as a new coordinator whose mailbox is not connected yet (or disconnect yours). **Expect:** /inbox shows one centred card: a mail icon, "No mailbox is connected yet.", the sentence under it and one green "Connect a mailbox" button that opens the Mailboxes page, with the sidebar still there.

## Round 7.5, sample mode
1. Sign in as the operator (/operator). Press **Add a sample company**. Type a company name, QA, an email address of yours (the "prospect") and the dates, then **Add the sample company**. **Expect:** "Sample company added", and the sign-up link emailed to that address (never shown). The company list shows the company with a **Sample** tag; the row shows counts and dates only, 0 mailboxes connected.
2. Open the emailed link as the prospect, choose a name and a password. **Expect:** you land in the product as an Owner who is also a coordinator (not as an Admin: an Admin sees no RFQ). Every screen carries a blue line: "Sample data: everything here is made up and nothing is sent."
3. Open RFQs and the Inbox. **Expect:** six RFQs whose customers end in "(sample)", at six steps: a new request to check; partners asked and waiting; prices compared; a quotation to send; sent and waiting for the customer; won. The Inbox shows eight made-up mails (all from `.example` addresses), one of them under Possible RFQs ("Do you do shipping?"). Open an RFQ's mail: the made-up mail shows.
4. Open the RFQ with the quotation to send, read the draft, press **Send**. **Expect:** the whole flow runs on screen (the checks run: a changed draft still asks you to read it again) and the message ends as sent with "Sample: not sent" where it would say "Sent". Nothing arrives anywhere: check the recipient's inbox (a `.example` address cannot receive) and that no mail appears in the Sent folder of any real mailbox.
5. Go to Mailboxes (as the prospect, or ask for it by URL /mailboxes). **Expect:** you cannot connect a mailbox: connecting, allowing, or removing one answers "This is a sample company: it has its own sample mailbox, and no real mailbox can be connected to it." The same for a WhatsApp line and for inviting people.
6. Back as the operator, open the company's row. **Expect:** the flag, the counts of users, RFQs (open 5, won 1), dates and state, and nothing of the made-up RFQs, mail or names. Extend, suspend or end its access like any company's; when it ends it is read only, then closes.
7. Arabic: switch the prospect to Arabic. **Expect:** the banner reads "بيانات تجريبية: كل ما هنا مختلق ولا يُرسل شيء." (AI-written Arabic, needs the native review.)
8. Not done by hand yet: the quotation PDF of the sample RFQs needs the file store and Chromium to be set up on the server (END-CHECKLIST); without the file store the three steps that need a quotation PDF are left out and the company has three RFQs.


## UI tour fixes (owner, 13 Dec: every account type)
Pages of the Coordinator, Owner, Admin, Manager and the operator were screenshotted and checked (`UI_TOUR=1 pnpm test:browser -- ui-tour.spec.ts --project=en`, and `ui-tour-operator.spec.ts` with `OPERATOR_DATABASE_URL`). Fixed:
1. Admin and Owner: the "Set up your company…" banner no longer touches the page title.
2. RFQs page: the Lane column's row lines ran at a different height from the other columns; they now line up.
3. Admin, Mailboxes: the actions column was a thin strip with one word a line; it now has room.
4. Admin, Team: the role selector was clipped ("Adi"); the lead line no longer says "no mail is sent" (invites are emailed since round 7.2).
5. Admin, Sanctions lists, "Load a list": the fields touched each other; they now sit in a row with room.
6. Operator list: the access dates stay on one line.
Try: open each of those pages as that role and look for the points above.

## Margin (owner, 13 Dec)
"Markup" is now "margin"; each coordinator has their own default margin; Spot remembers the margin per customer and lane; with a manager the manager approves the margin of every quotation. Try, in English (the Arabic wording is AI-written and needs the native review):
1. Sign in as a coordinator, open **Account**. **Expect:** a card "My default margin" with "My default margin (%)". Type 8, press Save: "Saved". Reload: 8 is still there. Type 100: it is refused ("Give your default margin as a number from 0 up to (not including) 100, or leave it empty."). The Manager, the Owner (not also a coordinator) and the Admin have no such card.
2. Take an RFQ of a customer you never quoted, with partner prices in, and open **Set the price**. **Expect:** "Suggested margin: 8% (your default)". Nothing is applied by itself: the field starts at 8, and the one button "Make the quotation draft at 8%" is your confirmation. Change it to 11 and make the draft. **Expect** (with no manager): no approval, the draft is made.
3. Send that quotation (Send). **Expect:** the usual send. Now open **Customers**, then that customer. **Expect:** a card **Margins** with one line: the lane (from, to, mode), "Set when you sent a quotation" and 11 in "Margin on cost (%)".
4. Open another RFQ of the same customer on the same lane, and after the partners reply open **Set the price**. **Expect:** "Suggested margin: 11% (your last quote to this customer on this lane)". A second RFQ of the same customer on another lane shows 11% too, as "(your last quote to this customer)". A different customer shows 8% "(your default)".
5. On the customer's page change the 11 to 9 and press **Save** ("Saved"; the line now says "Typed by you"). The next suggestion for that lane is 9%. Press **Remove**: the next suggestion falls back to your default (8%).
6. Sign in as a second coordinator and open the same customer. **Expect:** an empty **Margins** card ("Nothing is remembered yet..."): yours are not shown to them. As the Owner, a Manager or the Admin the customer page (Owner only) has no Margins card at all.
7. Managers on (Admin: Team, Managers switch) and the coordinator has a manager. Make a quotation at any margin, even 1%. **Expect:** the draft is made, the notice "<manager> is asked to approve this margin...", the manager gets the alert "needs your approval: margin.", and Send says "Waiting for approval by <manager>". The manager approves on the Approvals page; then Send comes back (you still press it). With the coordinator's manager removed (or Managers off), there is no approval at all.
8. Look at the left menu as a coordinator (Records) and as the Owner: **Markup rules** is gone from both, and /margin-rules says the page is not found.
9. As the Owner open **Policy**. **Expect:** "Sales defaults" has no "Default markup on cost" field; the card now called "Manager's approval" has only "Remind the manager once after (working hours)", and says the manager approves the margin of every quotation; there is no minimum margin and no "Approve the markup on a quotation" choice. Set-up questions: the Owner has 4 questions (the default-margin one is gone).
10. Wording: the quotation page note reads "For you only ...: cost, margin on cost, profit as a share of the selling price, profit"; the Reports table column is "Margin on sent quotations".

## Tabs, info marks and the Inbox number (owner, 13 Dec)
1. Coordinator, Settings → Place aliases. **Expect:** three tabs on top (Place aliases, Sanctions lists, What Spot has learned); no links at the bottom of the page; a one-line intro with an ⓘ that opens the longer explanation; the table fills the page width.
2. Click each tab. **Expect:** the same three tabs on each of the three pages, the current one highlighted.
3. My footer. **Expect:** the page fills the width; the note "Your footer is added to every mail you write…" is behind the ⓘ beside the intro line.
4. Other pages that had a standing note (a draft card, "Requests wait as drafts…", "Lowest price is only a mark", "One request per partner…", the IMAP form, the Gmail note, the attachment note): each now shows a small ⓘ; press it to read the note.
5. Disconnect your mailbox. **Expect:** the Inbox entry in the sidebar shows no number (it carried the count of RFQs that need you); the RFQs page still lists them.

## Alerts are read by opening the page (owner, 13 Dec)
1. With unread alerts, press the bell. **Expect:** the page lists them; the bell number goes to 0 at once; there is no "Mark all as read" button and no "Unread" tags.
2. Leave and press the bell again. **Expect:** the alerts you saw are gone ("Nothing new…"); only alerts that arrived since are listed.

## Mailbox connects reading, with managing and sending agreed (owner, 13 Dec)
1. Disconnect, then connect a Microsoft mailbox. **Expect:** after the Microsoft page (which now asks for read, change and send together) the row says "Spot is reading this mailbox." with an ⓘ; no "Start reading", no "Allow sending", no "Stop allowing".
2. **Read mail from the last** is 7 days; change it to 1 day. **Expect:** it applies at once; Pause holds reading and sending.
3. Connect a different address than before. **Expect:** the Mailboxes page shows the new address only. RFQs made from the earlier mailbox stay (they are records), see REVIEW-LATER.

## Possible RFQs are read; partner mail is "Partner replied" (owner, 13 Dec)
1. Open Junk, open the mail "Request for Quotation: 1 x 40'HC Shanghai to Jebel Ali" (sender: your Gmail). **Expect:** the AI-reading notice once, then "Spot is reading this mail…", then the RFQ pane opens (a clear request) or "Spot is not sure…" with the two buttons.
2. A mail from a known partner's address that is on no RFQ. **Expect:** the row says "Partner replied", not "Possible RFQ"; the panel offers to link it to one of your RFQs.
3. Send yourself a clear request from another address into the Inbox. **Expect:** within a minute it is an RFQ by itself.

## Trust this sender, and Not an RFQ (owner, 13 Dec)
1. Open the Junk mail from your Gmail, press **Trust this sender**. **Expect:** "Trusted: <address>", the mail is read at once (RFQ pane or "not sure"); Mailboxes shows **Trusted senders** with the address and **Remove**. Send another mail from that address that Outlook files in Junk: **Expect:** it is read within a minute.
2. On an RFQ made from a mail that is not a request, press **Not an RFQ** next to Confirm request details and confirm. **Expect:** you land in the Inbox, the mail is ordinary (no Possible mark), the RFQ shows under cancelled.
3. After a partner request or customer mail was sent, **Not an RFQ** answers "Mail has already gone out…": use Cancel.
