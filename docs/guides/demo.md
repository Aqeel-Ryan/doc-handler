---
type: guide
status: current
summary: "The demo company (fictional Qatar and GCC data, labelled as such) and the scenario player: ten scenarios run through the real mail, upload, chat-photo and milestone code, nothing is ever sent."
known-issues:
  - "The 'missing VGM' scenario is NOT built as a missing-VGM alert: MARSA has no rule that raises one. The scenario shows the booking confirmation on file, then the VGM declaration arriving and being read and checked."
  - "The export scenario prepares the export declaration worksheet and pack (kind Export clearance); the required-documents part of the pack says 'No rule configured' until you upload your own customs rules."
  - "The 'urgent air' and 'GCC road FTL' scenarios read an air waybill and a CMR and then build a quote from a made-up airline or haulier sheet (imported once into the demo company, dates moved to today). The quote is built for a job the scenario creates, not from the document: the enquiry-by-email reader still knows only sea (FCL, LCL) lanes"
  - "The documents are the synthetic corpora in test-corpus-parity and test-corpus-synthetic. In production with a live model they are sent to the model, which is allowed for synthetic documents only (D-08, D-33)."
  - "There is no reset: each play is a new run (a new shipment). The operator closes a demo company like any other."
---
# The demo company and the scenario player

- **Making one:** the platform operator calls `POST /operator/demo`; it returns four sign-in details once (Owner, Sales, Operations, Accounts; passwords are random, nothing is kept in clear). The company is **fictional on its face**: its name is "Gulf Gate Logistics W.L.L (DEMO, fictional data)", the people end in "(fictional)", their addresses are `@demo.marsa.invalid`, clients and partners say "(fictional)" and use `example.test` addresses that receive nothing. `company_setting.demo` marks it (migration 0088); the app shows a **banner on every page** saying so, in English or Arabic. It is on the internal plan (no limits, never invoiced) with extraction v2 on.
- **Playing a scenario** (`/demo`, Owners and Managers of the demo company only; any other company has none and is refused): Play runs the steps through the real code: the Sales mail flow (a booking request and an RFQ open a job and draft the rate requests), document upload (the files are read with the recorded or live model), the chat intake (a photo is held, the shipment is named, the photo is cleaned and filed), and a milestone that drafts the customer's status update. Each step says what happened and links to it. **Nothing is sent**; drafts stay drafts (a test checks no message is sent or queued).
- **The ten:** sea FCL booking by email; urgent air (air waybill); GCC road FTL (CMR); reefer import (health certificate and sea waybill); RFQ by email; export (invoice and packing list, then the export declaration worksheet); a full import file (invoice, packing list, draft B/L, arrival notice); status update from a milestone; VGM declaration arriving; a scanned B/L photo sent on WhatsApp. Defined as data in `apps/api/src/modules/demo/scenarios.ts`, run by `player.ts`.
- Each play makes a new shipment, so a repeat is never a duplicate of the last.
