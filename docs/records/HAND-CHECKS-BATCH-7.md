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
1. Add a company: name, country, the Admin's address, start today, end in a year. **Expect:** "Company added", and a line saying the Admin's sign-up link is not shown here (it is emailed from the next release; until then run `pnpm admin:invite` on the server).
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
