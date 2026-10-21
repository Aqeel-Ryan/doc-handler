# What I need from you

Everything this build could not do by itself, with the exact steps. The app already shows each of these as "Not set up yet" (or works without them) until you do them.

## 1. Google sign-in for mailboxes (needed for Connect Google and Send)
Follow **docs/GOOGLE-SETUP.md** (about 10 minutes, click by click): create a Google Cloud project, turn on the Gmail API, make the consent screen External + Testing, add yourself as a test user, create a Web client with the redirect URI `http://localhost:3000/mail/google/callback`, then put `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and a generated `MAIL_TOKEN_KEY` in `.env` and restart the API and worker.
Nothing was tried against real Google in this build.

## 2. Try the mailbox once it is set up
Account → Your email → Connect Google → look at the dry run → Start. Then Account → Allow MARSA to send → open a problem → Read and send. Sandbox is on: the message goes only to the Owner's address (owner@marsa.local in development cannot receive mail: change the Owner's email on a real account first, or invite yourself as an Owner with a real address).

## 3. A real Outlook `.msg` file
I could not produce an Outlook `.msg` here to test with. Drop one real `.msg` (with a PDF attached) on a shipment and tell me if anything looks wrong.

## 4. Questions only you (or a broker) can answer
- **Retention period in Qatar** for freight forwarders' records. Default is 5 years from archiving (GCC guide, control 5). Confirm or give me the Qatar figure.
- **Golden cassettes**: allow one recording run against the Anthropic API (`LLM_MODE=record pnpm corpus:argus`, about 14 small calls) so `pnpm test:golden` can pass again.

## 5. Before any customer uses it
Work through **docs/PRE-DEPLOY-CHECKLIST.md**.
