# FIRST DAY: a pilot company's first day with MARSA Spot

One page for the person running the day. Screen and button names are the app's own words (see `docs/guides/`). Rule of the day: **nothing goes out by itself; a person presses every Send** (decision 5). Nothing here has been tried with a real mailbox, real partners or a real host yet (`docs/FINAL.md`): treat the day as the first real test and write everything down.

## Before they arrive (the Developer and the Owner; END-CHECKLIST stages 1 to 7)
- The host is up on https; `NODE_ENV=production`; the keys are set and an offline copy exists (1.4, 1.4d); the browser-test seed has NOT been run and no `E2E_*` switch is set (11.1); port 4110 is private.
- MARSA's operator account exists on the server (`pnpm operator:create`, END-CHECKLIST 8.0) and the operator has signed in once at `/operator/sign-in` and set up two-step sign-in (the operator's account always needs it; nobody else is made to: decision 76).
- A database dump and a bucket mirror were taken just before (9.3). The model is on only if 4.6 (Anthropic's answer) and 5.1 (the privacy text) are done; otherwise leave it off and the rules read everything.
- Sanctions lists are loaded (6.1) or the team knows every draft will say "not screened". Both WhatsApp lines are OFF.
- Printed: this page, the phone numbers below, and the guides folder.

## The day starts with the operator (about 10 minutes, MARSA's owner)
1. **Add the company.** The operator signs in at `/operator`, presses **Add a company** and fills the company name, the country (two letters), **The Admin's email address**, **Access starts** (today or earlier, or the company shows as Not started and nothing can be created) and **Access ends**. The row then shows the state **Active**. The end date is the first day without normal access; for 30 days after it people can only look and export, and then the account closes. Write the end date on the sheet: the Owner and the Admin get a bell alert 14, 7 and 1 days before it. Only the operator can extend it. The operator never sees what the company holds, and never sees the Admin's sign-up link (see the guide "The operator console").
2. **The Admin gets the sign-up link.** It is one use and valid 7 days, and it registers exactly the address it was sent to. When the system email is set up (END-CHECKLIST 1.4f) adding the company in the console emails it to the Admin's address at once and the operator never sees it; if it did not arrive or has run out, press **Send a fresh sign-up link to the Admin** beside the company (the earlier link stops working). When the system email is not set up, the person who runs the server prints a link: `pnpm admin:invite -- --company <company id> --admin-email <the Admin's address>` (the company id is the id of the company in the database; the console does not show it) and hands it to the Admin. Without the operator console, `pnpm company:create` (8.1) still makes a company and prints the same kind of link.
3. **The Admin opens the link**, types a name, chooses a password (at least 10 characters) and is signed in. Two-step sign-in is the Admin's own choice and is off until they switch it on on Account.

## The first hour, with the Admin (about 60 minutes)
0. **The first questions.** At the top of the page a line says "Set up your company with a few short questions." Press **Start the questions**: three questions (the common mailbox address, whether managers are used, the partner protection document). Every one has **Not sure, leave it off**; nothing is saved until **Confirm and save**; **Skip for now** is allowed. Each answer can be changed later on the usual page (see the guide "Set up your company").
1. **Sign in** as the Admin. System set-up: **Domains** (the company's own domains, never gmail.com), **Integrations** (the common mailbox address), **Security**, **Caps** (image reads a day, mails an hour, list age); leave **Aqeel, the assistant** on with its defaults, or switch it off if the Owner says so; leave WhatsApp alone (it is off).
2. **People** (Team): invite the Owner, each coordinator and any Manager (switch **Managers** on only if wanted); set each short **Handle**; each person is emailed a one-time sign-up link (it works once and runs out in 7 days; if the system email is not set up, Team shows you the link and you hand it over yourself) and sets a name and a password; two-step sign-in is optional and is switched on by the person on Account.
3. **Mailboxes**: the Admin connects the common mailbox; each coordinator presses **Connect Google** / **Connect Microsoft** (or the IMAP form). Do not press **Start reading** yet except on the common mailbox, with no look-back (9.2). Each coordinator decides **Allow sending from this mailbox** and writes a signature.
4. **Partners**: **Add many partners from a file** (CSV, template provided) or add three by hand with their routes; rate sheets only if the coordinators have clean ones.
5. **Customers**: add the first five real customers and their contacts (a new customer is also made from an unknown sender's mail, with **This name is right**).
6. **The Owner** signs in and sees the same line with five first questions (working days, quotation currency, default markup, payment terms, how long to wait for partners); answer or skip them. Then, in **Policy**: default markup on cost, working days and hours, blocked countries, payment terms (off unless wanted); **Markup rules** if any; **Exchange rates**: type each pair with its source and date, only rates you can source; **Settings**: place aliases. **Sanctions lists**: check their age; the Owner names the sanctions reviewer(s).
7. Ten minutes: the Admin reads one draft aloud (below) so everyone knows what a good request looks like.

## The first real request through (a coordinator, with the Admin beside)
1. **Inbox**: the customer's request came to the common mailbox and, when Spot could read it, is an RFQ row with no one on it: it is under **Needs me** (the Inbox opens your own mailbox and has no switch to the common one). Press its row. The RFQ pane opens and the first press of a button claims it for you (or press **Claim**).
2. **Check the request**: read the customer, **This name is right** (or **Correct it**), the places, the cargo; fix what is missing under **Edit details**; press **Confirm request details**. It writes no drafts and sends nothing.
3. **Ask the partners**: tick the partners (nobody is ticked for you when the request needs reefer, dangerous goods or oversized handling), press **Draft the requests**, open each request draft and read it; **the Admin reads the first draft before anyone presses Send**; then **Send** (or **Send all**), each with its checks.
4. When a price is in, **Compare prices** opens by itself. **Choose this option**; answer the coverage question yourself from the partner's own sentence (**Yes** only if the price reaches the place named); tick **I checked these against the attachment** for any price read from a picture.
5. **Set the price**: **Use this markup**, validity, payment terms (nothing is pre-selected); make the quotation; **Send the quotation**. **For the first quotation, make a test customer with a contact at an internal address first and send it there** (it then stays clear of the real customer), check the PDF (View and Download), then send the real one.
6. **Customer's answer**: record the outcome when it comes. Ask Aqeel "What needs me today?" once to see it work.

## What to watch and write down (one sheet, one line per event)
- Every price, date, place or coverage reading that was wrong or blank, with the partner's mail; every question that confused someone; every screen where the coordinator did not know the next press.
- Every sanctions notice and what the reviewer did; every "Possible RFQ" the sorter marked, and whether it was one.
- Time from mail to quotation sent; the model's spend that day (the Anthropic Console; `llm_usage`); any error text, copied exactly.
- Anything sent that nobody pressed Send for: **stop and call the Developer at once** (it must never happen).

## Who to call
- Product or technical fault: the Developer: ________ (phone) ________ (backup).
- Access, mailboxes, people, the host: the Admin: ________.
- A pricing, policy or sanctions question: the Owner: ________.
- A person who forgot their password (any role, an Admin or an Owner too): **Forgot password?** on the sign-in page emails a one-time link, valid 30 minutes (needs the system email, END-CHECKLIST 1.4f). A person who lost the password and the authenticator, or a company with no system email: the Developer on the server (`pnpm owner:reset`, 2.9). A coordinator or manager who lost their phone and recovery codes: the Admin presses **Reset two-step sign-in** on the Team screen.
- The company's access dates, a company that must be extended, suspended or closed: MARSA's operator: ________.

## What NOT to do on day one
- No live partner send until the Admin has read a draft; no real quotation to a customer before the internal test send of step 5.
- Do not press **Start reading** on every mailbox, and do not choose a look-back on day one.
- Do not switch WhatsApp or its lines on (needs Meta, the lawyer's answer 5.5 and the Admin's sync: END-CHECKLIST 10.18); do not switch on Aqeel's "polish".
- Do not type an exchange rate you cannot source, or import a sanctions list you did not choose with the compliance adviser.
- Do not accept a price read from a picture, or any coverage answer, without reading the original; the readers are right about half the time on whole replies and blank when unsure (FINAL.md section 2).
- Do not run the seed, the browser tests or any `E2E_*` setting on this host; do not share logins; do not give the Admin role to a coordinator.
- At the end of the day: a database dump and a note of what went wrong go to the Developer, and the Owner reads the sheet.
