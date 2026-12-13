# MARSA Spot screen guides

These guides are written for a freight coordinator who is not technical. They are the only source Aqeel (the in-app assistant, Round 9) uses to answer "how do I..." questions, so each one says what the screen really does today, in the words the screen uses. They are plain Markdown files, one per screen, indexed by their front matter.

Last full check: 2026-12-13 (round 7.4, with the second pass for sign-up, Forgot password and Team after round 7.2), by reading the code (web screens, API controllers, the intake, sourcing, mail and access packages) against the build of 12 and 13 December: the RFQs page, three smart folders, no mailbox switch, "Confirm request details" and a separate Ask the partners step, pictures loading when a mail opens, the first questions, reefer fields and partner marks, the operator console and access period, and two-step sign-in as each person's own choice (decision 76). The app was not run for this check.

Earlier checks: 2026-12-03 for the whole set, and round 3.2 (2026-12-08) when all RFQ work moved into the RFQ pane.

Round 5.4 (2026-12-09): ten jobs were worked through the real screens by a tester who had only these guides (`docs/records/GUIDE-TEST-RESULTS.md`). The guides for the Inbox, the RFQ pane, Partner prices, Compare and quotation, Booking, Customers, Customer answer, Possible RFQ and the new WhatsApp guide were corrected from what it found.

## How a guide is written

Every guide starts with four front-matter lines between `---` marks:

```
screen:   the screen's name exactly as in the app's navigation (or its page title)
path:     its address in the app
who:      Owner / coordinators, and any limit on who may do what
updated:  the date the guide was last checked against the code
```

Then, in this order, the sections (second-level headings):

1. **What this screen is for**
2. **What you can do here**: each action is a short numbered how-to, using the button and field names exactly as they appear in English in the app (in bold)
3. **What Spot never does here**: for example "it never sends by itself: a mail goes only when you press Send"
4. **Things people ask**: five to eight short questions with short answers
5. **Related screens**: names, not addresses

Rules for the text:

- Plain English, about one page. No code, no jargon, no database words.
- Say only what the code does. If a behaviour cannot be verified in the code, leave it out of the guide and list it under "Not verified" below.
- If the screen does something confusing or wrong today, say how it really behaves (a "Known problem" line is allowed), and tell the owner so it can be fixed in the app; do not describe the behaviour the screen ought to have.
- Each guide has a line "Verified against the code on <date>." under its title and, at the end, an HTML comment naming the files it was checked against. Aqeel does not show the comment.
- Names of other screens in "Related screens" must match a `screen:` value below.

## The rule for every round

Every build round adds or updates the guide of each screen it changes, in the same round, before the round closes. A new screen gets a new guide and a new row in the table below. A changed screen gets its guide re-read against the code, its `updated:` date changed, and the "Verified" line renewed. A screen that is removed has its guide removed and its row deleted. A round is not done while a screen it touched has an old guide. (SPOT-PLAN: "Every round from 4 on: docs/guides/<screen>.md for each screen it adds.")

## Index

| Screen | Path | File |
| --- | --- | --- |
| Inbox (the coordinator's home: your mailbox, three smart folders, the Folders group, list with status tags, Needs me, RFQ mail chip, preview, focus view, conversation) | /inbox | [inbox.md](inbox.md) |
| The RFQ pane (all the work on an RFQ, step by step, in the Inbox; Confirm request details; widening; replaces the Check the request and Review the price pages) | /inbox?rfq=&lt;id&gt;&amp;step=&lt;step&gt; | [check-and-price.md](check-and-price.md) |
| RFQs (every RFQ in four tabs: Ongoing, Won, Lost, Passed on by me) | /rfqs | [rfqs.md](rfqs.md) |
| Reefer cargo and partner marks (the set temperature, the optional reefer details, a temperature on LCL, Reefer / Dangerous goods / Oversized marks on partners) | /inbox | [reefer-and-capabilities.md](reefer-and-capabilities.md) |
| New RFQ | /rfqs/new | [new-rfq.md](new-rfq.md) |
| The RFQ page (read-only details and timeline; back link to the inbox or to the RFQs page) | /rfqs/&lt;id&gt; | [rfq-page.md](rfq-page.md) |
| Manager's approval (the coordinator's card in the pane; the manager's Approvals page) | /approvals, /rfqs/&lt;id&gt; | [approvals.md](approvals.md) |
| Partner prices (the step Ask the partners of the RFQ pane: choose who to ask, Draft the requests, replies, prices) | /inbox | [partner-prices.md](partner-prices.md) |
| Customer answer (the step Customer’s answer of the RFQ pane) | /inbox | [customer-answers.md](customer-answers.md) |
| Possible RFQ (the mark in the Inbox list, with Make an RFQ from it and Not for us) | /inbox | [possible-rfq.md](possible-rfq.md) |
| WhatsApp customer chat (a chat in the Inbox list: reply, the 24-hour window, opt-in, which customer it is, making an RFQ, the quotation on WhatsApp, Accept and Ask a question) | /inbox | [whatsapp.md](whatsapp.md) |
| Customers (and a customer's page) | /customers, /customers/&lt;id&gt; | [customers.md](customers.md) |
| Partners | /partners | [partners.md](partners.md) |
| Settings (place aliases; a coordinator's) | /settings | [settings.md](settings.md) |
| What Spot has learned | /settings/learning | [learning.md](learning.md) |
| Policy (the Owner's) | /policy | [policy.md](policy.md) |
| Reports (the Owner's; later) | /reports | [reports.md](reports.md) |
| System set-up (the Admin's: domains, integrations, security, caps) | /system/<id> | [system.md](system.md) |
| Mailboxes | /mailboxes | [mailboxes.md](mailboxes.md) |
| The inbox and the read-state rule (what happens underneath) | /inbox | [inbox-read-state.md](inbox-read-state.md) |
| Alerts (the bell) | /alerts | [alerts.md](alerts.md) |
| Team (the Admin's: emailed invites, Reset two-step sign-in) | /team | [team.md](team.md) |
| Set up your company (the first questions: the Admin's 3, the Owner's 4) | /setup | [setup.md](setup.md) |
| The operator console (MARSA's owner only: add companies, access dates, history; what companies see when access ends) | /operator | [operator-console.md](operator-console.md) |
| Sign in (with optional two-step sign-in, the waits after wrong passwords) | /sign-in | [sign-in.md](sign-in.md) |
| Sign up (the emailed one-time sign-up link: name and password, 7 days, one use, what if it did not arrive) | /invite/&lt;token&gt; | [sign-up.md](sign-up.md) |
| Forgot password (the link under the sign-in form, the 30-minute one-time link, the same answer for any address, two-step stays on) | /forgot-password, /reset-password/&lt;token&gt; | [forgot-password.md](forgot-password.md) |
| Account (name, language, password, optional two-step sign-in) | /account | [account.md](account.md) |
| Language switch | menu on your name | [language-switch.md](language-switch.md) |
| Audit log (the Admin: security; the Owner: business) | /audit | [audit-log.md](audit-log.md) |
| Rate sheets (upload and check a CSV, versions, activate; the "Use my rate sheets" button) | /rate-sheets | [rate-sheets.md](rate-sheets.md) |
| Destination tariff (placeholder page) | /destination-tariff | [coming-soon-screens.md](coming-soon-screens.md) |
| Margins (the suggested margin, My default margin, a customer's Margins card, the manager's approval of each quotation) | /inbox, /customers/<id>, /account | [margins.md](margins.md) |
| Outcome (in the RFQ pane: won, lost, pause, cancel, reopen) | /inbox | [outcome.md](outcome.md) |
| Booking (the won steps of the RFQ pane: protection document, booking confirmation, hand-over documents, Passed on by me) | /inbox | [booking.md](booking.md) |
| Partner protection document (the Owner's upload, the Admin's switch) | /settings/protection, /system/protection | [protection-document.md](protection-document.md) |
| Archive (closed RFQs and the numbers) | /archive | [archive.md](archive.md) |
| Compare, choose and quotation (incomplete options, what a hand-entered price covers) | /inbox | [compare-and-quotation.md](compare-and-quotation.md) |
| The second lane and the second-lane review (add or remove a second lane, "does this RFQ need a second lane?") | /inbox | [second-lane.md](second-lane.md) |
| Exchange rates (the company's own rates, the age warning) | /exchange-rates | [exchange-rates.md](exchange-rates.md) |
| Payment terms (optional: the company switch, a customer's terms, terms on a quotation, the limit warning) | /settings, /customers/<id>, /inbox | [payment-terms.md](payment-terms.md) |
| Aqeel (the assistant) | /aqeel | [aqeel.md](aqeel.md) |
| My footer (your email footer: lines, logo, your own HTML footer; the preview) | /account/footer | [footer.md](footer.md) |
| My choices (your answers to the questions Spot asks once; only while Aqeel is off) | /account/choices | [choices.md](choices.md) |
| My weekly LCL list (the switch, the colleague's address, the lists Spot prepared) | /account/lcl-digest | [lcl-digest.md](lcl-digest.md) |

Not given a guide on purpose: the page at /design (a specimen of the app's colours and parts, not in the menu) and /freight-partners (it redirects to Partners).

## Not verified

Left out of the guides because the code could not confirm them, or because the app was not run.

- **Two-step sign-in being required (fixed in Round 5).** Settings used to say people without it "are held on their Account page". No code holds anyone, so the text now says people are asked on their Account page to set it up and nobody is stopped from signing in.
- **Where alerts appear (fixed in Round 5).** The bell in the top of the left menu opens the Alerts page; see alerts.md. How the alert lines read in Arabic beyond the fixed sentences was not checked.
- **Sending, end to end.** Every Send in the app is a person's own press, and the guides now say so (partner requests, reminders and questions, the quotation, a reply in a mail or a WhatsApp chat, the booking confirmation, a question to a colleague, a hand-over mail). That mail really reaches Google, Microsoft or an IMAP server was not run: the tests use a stand-in mail door. What a sent message looks like to the receiver, and the real delivery of reminders to slow partners, were not checked.
- **How well Spot reads text.** What the paste box, the mail reader and the partner-reply reader fill in or find depends on the reading models and recordings, and on whether a model is switched on in a given install. The guides say only that unreadable fields are left blank.
- **Receiving mail end to end.** That a reply or a request really arrives from Google, Microsoft or an IMAP server was not run. The guides rely on the code and the plan notes.
- **Arabic screen text.** Whether every Arabic string reads well was not checked (see `docs/LATER-ARABIC.md`).
- **The exact format of an RFQ reference**, and what the status "Closed" covers beyond "nothing else applies".
- **Excel (.xlsx) rate sheets.** See rate-sheets.md for what is read. Second lanes and scanned files are built and described in second-lane.md and the RFQ pane guide.
- **What happens when an invite link is opened for an email that got an account by another way in the meantime.** Team refuses to invite an address that already has an account; the case where an account is made after the invite was sent was not run (the code refuses it with "Someone already uses that email.").
- **Layout on a phone or tablet** beyond the fact that under 900 pixels the left menu becomes a top bar with a **Menu** button.
- **Reading the common mailbox from the Inbox.** The Inbox opens the person's own mailbox and has no switch (12 Dec). How a coordinator opens a mail in the common mailbox that is not an RFQ, and where a Possible RFQ mark in the common mailbox is seen, was not found in the code.
- **Sign-up by email and Forgot password (round 7.2).** Guides written and the Team, Sign in and operator console guides re-read in the second pass of round 7.4, from the code. Not run: that the mail really arrives from a real mail server (the tests use a stand-in), and the Arabic of the two mails and the new screens.
- **Screen text that still says the old two-step rule.** The line on System set-up, Security, and the note on the invite page still say two-step is required of the Admin and the Owner (decision 76 changed that); the guides say what the code does.
- **The first questions, the operator console and reefer details in a browser.** Read from the code only; no browser walk, and no Arabic check.
