# FIRST DAY: a pilot company's first day with MARSA Spot

One page for the person running the day. Screen and button names are the app's own words (see `docs/guides/`). Rule of the day: **nothing goes out by itself; a person presses every Send** (decision 5). Nothing here has been tried with a real mailbox, real partners or a real host yet (`docs/FINAL.md`): treat the day as the first real test and write everything down.

## Before they arrive (the Developer and the Owner; END-CHECKLIST stages 1 to 7)
- The host is up on https; `NODE_ENV=production`; the keys are set and an offline copy exists (1.4, 1.4d); the browser-test seed has NOT been run and no `E2E_*` switch is set (11.1); port 4110 is private.
- The company exists (`pnpm company:create`, 8.1); the Admin has set a password (two-step sign-in is each person's own choice, off until they switch it on: decision 76).
- A database dump and a bucket mirror were taken just before (9.3). The model is on only if 4.6 (Anthropic's answer) and 5.1 (the privacy text) are done; otherwise leave it off and the rules read everything.
- Sanctions lists are loaded (6.1) or the team knows every draft will say "not screened". Both WhatsApp lines are OFF.
- Printed: this page, the phone numbers below, and the guides folder.

## The first hour, with the Admin (about 60 minutes)
1. **Sign in** as the Admin. System set-up: **Domains** (the company's own domains, never gmail.com), **Integrations** (the common mailbox address), **Security**, **Caps** (image reads a day, mails an hour, list age); leave **Aqeel, the assistant** on with its defaults, or switch it off if the Owner says so; leave WhatsApp alone (it is off).
2. **People** (Team): invite the Owner, each coordinator and any Manager (switch **Managers** on only if wanted); set each short **Handle**; every person opens their link and sets a password; two-step sign-in is optional and is switched on by the person on Account.
3. **Mailboxes**: the Admin connects the common mailbox; each coordinator presses **Connect Google** / **Connect Microsoft** (or the IMAP form). Do not press **Start reading** yet except on the common mailbox, with no look-back (9.2). Each coordinator decides **Allow sending from this mailbox** and writes a signature.
4. **Partners**: **Add many partners from a file** (CSV, template provided) or add three by hand with their routes; rate sheets only if the coordinators have clean ones.
5. **Customers**: add the first five real customers and their contacts (a new customer is also made from an unknown sender's mail, with **This name is right**).
6. **The Owner**, in **Policy**: default markup on cost, working days and hours, blocked countries, payment terms (off unless wanted); **Markup rules** if any; **Exchange rates**: type each pair with its source and date, only rates you can source; **Settings**: place aliases. **Sanctions lists**: check their age; the Owner names the sanctions reviewer(s).
7. Ten minutes: the Admin reads one draft aloud (below) so everyone knows what a good request looks like.

## The first real request through (a coordinator, with the Admin beside)
1. **Inbox**, **Mailbox**: choose the **common mailbox**; press the customer's mail row. The RFQ pane opens.
2. **Check the request**: read the customer, **This name is right** (or **Correct it**), the places, the cargo; fix what is missing under **Edit details**; tick the partners under **Who to ask**; press **Looks right, ask the partners**. Nothing is sent by this.
3. **Ask the partners**: open each request draft and read it; **the Admin reads the first draft before anyone presses Send**; then **Send** (or **Send all**), each with its checks.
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
- A locked-out Admin or Owner: the Developer on the server (`pnpm owner:reset`, 2.9); there is no "forgot password" page for them by design.

## What NOT to do on day one
- No live partner send until the Admin has read a draft; no real quotation to a customer before the internal test send of step 5.
- Do not press **Start reading** on every mailbox, and do not choose a look-back on day one.
- Do not switch WhatsApp or its lines on (needs Meta, the lawyer's answer 5.5 and the Admin's sync: END-CHECKLIST 10.18); do not switch on Aqeel's "polish".
- Do not type an exchange rate you cannot source, or import a sanctions list you did not choose with the compliance adviser.
- Do not accept a price read from a picture, or any coverage answer, without reading the original; the readers are right about half the time on whole replies and blank when unsure (FINAL.md section 2).
- Do not run the seed, the browser tests or any `E2E_*` setting on this host; do not share logins; do not give the Admin role to a coordinator.
- At the end of the day: a database dump and a note of what went wrong go to the Developer, and the Owner reads the sheet.
