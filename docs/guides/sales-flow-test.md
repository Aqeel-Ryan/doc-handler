---
type: guide
status: current
summary: "Run one whole Sales job through the real screens against a local mail server, with a screenshot and a pass/fail check after every step."
tags: [marsa/tools, marsa/workflow]
---
# Sales flow test: a job from enquiry to hand-over, with the screens

`tools/dev/sales-flow/` drives the real web app as the Sales dev account and plays the customer and three freight partners through the local mail test server ([[tools/dev/mailtest/GUIDE|mail test guide]]). It saves a screenshot after every step and writes `tmp/ui-flow/<run>/report.html`: open it to see each step's screen and what was checked on it (green passed, red failed).

## Run it

1. `pnpm mailtest:up` (once; Docker). The module has three partner mailboxes (`rates@gulfbridge.test`, `rates@jebelcrest.test`, `rates@najdmeridian.test`) and customers `customer` to `customer5`.
2. `MAIL_SYNC_SECONDS=15 pnpm mailtest:dev` (the app, with the test CA trusted and `TRUSTED_AUTH_SERVERS=mail.marsa.local`, see below).
3. `pnpm ui:sales-setup` once: connects Sales's mailbox to the test server, allows sending and loads the three partners on Ningbo to Hamad.
4. `pnpm ui:sales-flow -- --customer customer2` runs the whole job. Use a customer MARSA has not met each time (the same customer asking the same thing twice is flagged a duplicate and the partners are held). Resume a run with `--from 4`, run one step with `--only 4`.
5. `pnpm ui:sales-flow -- --scenario incomplete --customer customer5` runs the other journey: a vague enquiry, MARSA asks, the customer answers.

**The send cap stays on.** A mailbox may send 20 messages an hour. A full run sends five, the incomplete-enquiry run one, so stay under four full runs an hour; the harness does not lift the cap.

## What it checks at each step

The header status says what is true now; only the step being worked on is open; the partner quotes read from a PDF, a Word file and a plain email carry price, carrier, transit time, sailing date and validity; once a quote is chosen the others cannot be answered; the customer's acceptance by email is read; the booking confirmation is sent; the job is handed to Documentation. Also the length of the page.

## Why the test server stamps a header

MARSA reads a partner's price only from a sender its own mail provider has authenticated (SPF, DKIM or DMARC pass, stamped by a server name MARSA trusts). The local test server checks nothing, so without help every reply is "sender could not be verified" and the price is, rightly, not read. `tools/dev/sales-flow/harness.mjs` adds the header a provider would add, with the server name `mail.marsa.local`, and `mailtest:dev` sets `TRUSTED_AUTH_SERVERS=mail.marsa.local`. Nothing about the rule is relaxed for anyone else.

## The screen sweep: every screen of every account

`pnpm ui:sweep` (add `-- --only dept.customs` for one account, `-- --mobile` to check a phone width too) signs in as the Owner, a Sales manager and each department's staff account in turn, opens every screen the account can reach and checks what a person would notice: the page loads, nothing in the browser console or from the server, no raw `undefined` / `NaN` / `[object Object]`, nothing wider than the window, no unlabeled button, no broken picture. It presses only harmless controls (tabs, filters, folds, "New ..." forms) and never anything that sends, saves, deletes or hands a job on. The screenshots and `report.html` land in `tmp/dept-sweep/<run>/`. A page a role may not use shows the plain "This page is not available" page, never an error.

## One job through every department

`node tools/dev/dept-flow/all.mjs --customer customer7 --before http://127.0.0.1:3100` runs the Sales flow and then Documentation, Operations, Customs, Transport and Accounts on the same job, each on its own account with its own test mailbox (`node tools/dev/dept-flow/setup.mjs` connects them once). Each department has its own script (`documentation.mjs`, `operations.mjs`, `customs.mjs`, `transport.mjs`, `accounts.mjs`; `--job JOB-...`, `--from N`, `--only N`) that prints every step as it finishes and writes a screenshot, what the page said and any browser error to `tmp/dept-flow/<department>-<run>/report.html`.

What each one does with real sends and real forms: Documentation asks the customer for documents and the customer answers with four PDFs (from `test-corpus-synthetic`), then the values are confirmed on the review screen; Operations records departed/arrived/discharged and sends the arrival update; Customs confirms the tariff code and procedure, the Owner lets the Customs person record filings on the Team screen, then filing, a query, duty paid and release; Transport adds a local haulier (`dispatch@haulier.test`), asks for a price, reads the reply, books, records the appointment, the delivery and the empty return; Accounts records the suppliers' invoice numbers, sends the invoice, pays the suppliers and records the customer's payment, which closes the job.

**Before and after.** `--before http://127.0.0.1:3100` opens a second window on the previous commit's web app (`git archive HEAD apps/web` into `tmp/before`, `next dev -p 3100`, same API) and shoots the same address after every step. `node tools/dev/change-report/build.mjs --flows <dirs> --extras tmp/change-report/extras --sweeps <dirs>` builds `tmp/change-report/<run>/report.html`: the change log, the flows with before and after side by side, the other screens, the quotation email before and after, what was found and not changed, and the sweep findings.

**Sign-in limit.** The app allows 20 sign-ins per 10 minutes per address. The tools keep each account's session in `tmp/sessions/` and reuse it, so they sign in once. Do not run several sweeps and flows at the same time: the dev server (Next in development mode) slows to a crawl and steps time out.
