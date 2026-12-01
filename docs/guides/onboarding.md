---
type: guide
status: current
summary: "Self-serve onboarding: register, confirm the email (the trial starts), then either connect a mailbox or forward mail to the company's own unique address; the first forwarded document starts a first shipment, and /start guides the review."
known-issues:
  - "Forwarding needs an inbound mail provider and a domain you set up (MX records and a route that POSTs each message to /webhooks/inbound-email). That is not built into MARSA and cannot be tested here: until INBOUND_MAIL_DOMAIN and INBOUND_WEBHOOK_SECRET are set the page says forwarding is not ready and the endpoint answers not_set_up (END-CHECKLIST F13)."
  - "A forwarded mail is filed and its documents read (the document pipeline); it does not run the Sales enquiry flow, which belongs to a connected mailbox."
  - "The endpoint takes { recipient, raw_base64 } with the secret in x-inbound-secret. Each provider needs a small relay to that shape; none is written."
---
# Onboarding

1. **Register** (`/register`; Sales only unless the owner opens more modules with `REGISTER_MODULES`, and closed with `none`): the company starts on the trial plan ([[docs/guides/trials]]). A company the owner creates in the operator console skips this: its first Owner opens a one-time invite link and chooses a password, and the company starts on the internal plan. **Confirm the email**: the 3 days and 25 requests start then.
2. **Bring mail in** (`/start`): connect Outlook or Gmail (Account → Your email), or **forward to your own address** `in-xxxxxxxxxxxx@<INBOUND_MAIL_DOMAIN>` (an Owner or Manager makes it once; it is random and unique to the company).
3. **MARSA reads the first email.** The inbound endpoint (`POST /webhooks/inbound-email`, secret in `x-inbound-secret`) finds the company from the local part (a table outside row-level security that holds only that and the company id), counts it as one request (kind `forward`; the same mail twice is one; a plan that holds it records it as held and does not read it), files it by its references like any mail, and, when it matches nothing but carries a document, **starts the company's first shipment (`FWD-001`)** so there is something to review. A mail with no document and no reference only becomes a mail.
4. **Guided review** (`/start`): three ticks (bring mail in, first email read, first document reviewed) and a button to the first document's Review page. An unknown address and a held request both answer "accepted", so nothing about other companies can be learned from the endpoint.
