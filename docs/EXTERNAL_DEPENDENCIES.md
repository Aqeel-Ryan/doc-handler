---
type: reference
status: current
summary: "What MARSA needs from outside that we do not have yet: service, access or data, who supplies it, and what works without it."
tags: [marsa/ops]
---
# External dependencies

Nothing here is faked. Each item says what runs today without it. Added to as the build goes (19 Nov 2026).

| Need | Why | Works today without it | Who supplies it |
|---|---|---|---|
| **An SMTP service for system emails** (`SYSTEM_MAIL_URL`, `SYSTEM_MAIL_FROM`) | Confirm-your-email and password-reset links. Not a customer's mailbox: it carries no shipment content | In development the message and link print in the API log. Production refuses to start without it. **A paid service may be involved: your choice, not made for you** | The owner |
| **`MFA_KEY`** | Encrypts two-step sign-in secrets at rest | Generate one: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` | The owner, kept in the secret manager |
| **Exchange Online application access policy** | Lets MARSA's Microsoft app read only the named shared mailboxes (shared mailboxes are ON for pilots) | Mailboxes connect per person today | The customer's Microsoft 365 admin. Steps to be written in [[docs/guides/MICROSOFT-SETUP]] with the shared-mailbox work |
| **Tracking data source** | Container and vessel movements | Manual dates, email-status parsing (planned) and AISstream positions. Vendor deferred until a pilot ([[docs/records/TRACKING-OPTIONS]]) | The owner, per pilot |
| **Private GCS bucket in `me-central1` for the tariff database, test corpora and sample PDFs** | A fresh clone needs them to pass tests | Copied by hand from a teammate | The owner creates the bucket and grants read to the developers |
| **Telegram bot** (`TELEGRAM_BOT_TOKEN`) | The internal team channel | Telegram is off, with a log line | The owner, from @BotFather (free) |
| **A WhatsApp message template** (`WA_TEMPLATE_NAME`) | Anything MARSA starts itself, or a reply after 24 hours, can only be a pre-approved template. Billable by Meta beyond its free tier | Nothing is sent outside the window | The owner, in WhatsApp Manager, after business verification |
| **Meta business verification** | WhatsApp cannot receive real messages without it | The simulator | The owner |
| **CargoWise eAdaptor test environment** (Phase 4) | Pushing a booking to CargoWise. MARSA sends a POST to the customer's eAdaptor endpoint with Basic authentication, but the XML message itself (its schema version, namespaces, and which fields CargoWise needs) comes from the customer's own CargoWise test environment. MARSA does not invent it | The adapter refuses with a plain message ("CargoWise needs the XML message from the customer's CargoWise test environment"). Native mode, a file export and a generic REST push work | The customer's CargoWise administrator: the eAdaptor URL, a test enterprise/server/company code, a service login, and one accepted example message to use as the template |
| **A TMS REST endpoint** (Phase 4) | The generic push: JSON to an https address the company owns | Native mode and the file export | The company's TMS vendor |
| **A client master to start from** | Booking matches clients against it | It starts empty and fills as people choose or create clients; a CSV import is not built | The company: an export of its customer list with CR and tax numbers |
| **Port community system access (Hamad Port)** (Phase 5) | Real vessel-arrival, discharge, hold, release and gate-out events in, and pre-notifications out, without a person typing or uploading them | Status mails, CSV upload, manual entry and a sandbox drive the same pipeline; a pre-notification is exported as a pack for a person to enter. No scraping of any portal | The port operator or the company's agent: the interface specification, test credentials, and permission to connect. MARSA does not guess the API |
| **Customs hold and release feed** | Instant alerts on a hold without anyone typing it | A person or a status mail records it (milestone kinds exist) | The customs system or the clearing agent's feed |

| **Sanctions lists** (Phase 6) | Screening shipment parties | Nothing is screened until the company imports a list (CSV or JSON); MARSA chooses none | The company's compliance function: which lists, and their files from the publishers |
| **Customs requirement rules** (Phase 6) | Required documents and permits by HS code | The Customs screen says "No rule configured" | The company's customs team: a CSV of its own rules |
| **Customs-system access** (Phase 6) | Filing a declaration electronically | None, by decision: MARSA submits nothing; it produces a declaration pack and a declarant enters it by hand and records the number | The customs authority; not needed for the manual flow |

| **Rate sheets** (Phase 7) | Building quotes | Nothing: MARSA ships no rate and fetches none; a quote comes only from a sheet the company imports or a partner's emailed reply | Each carrier or partner: the contract or spot sheet as Excel/CSV |

Later phases will add: payment provider.
