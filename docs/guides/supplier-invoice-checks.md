---
type: guide
status: current
summary: "What MARSA checks on a supplier invoice: matching by reference, arithmetic and VAT, government fees, the Saudi e-invoice QR, the VAT number's format, bank details stored once, a cost that arrived after the customer was invoiced."
known-issues:
  - "The VAT number, the QR text and the bank details are entered with the invoice (the form, the API, a CSV); the reading of an emailed invoice does not yet take them from the document, and a QR printed on a page is not decoded from the image."
  - "Supplier invoices are Accounts-only: every route is licensed to Accounts, so a company without it has no supplier invoices here and no late-cost path. There is no TMS route for a late cost."
  - "Tested on anonymised figures from a Saudi clearing agent's invoice; the real images are not in the repository."
aliases: ["Supplier invoice checks"]
tags: [marsa/accounts]
---
# Supplier invoice checks

Code: `packages/module-workflow/src/phase8/supplier-checks.ts` (the checks, supplier contacts, the request to a supplier), `purchase.ts` (recording, matching, posting), `packages/kernel/src/zatca-qr.ts` (the e-invoice adapter), migrations 0131 and 0133.

- **Matching** (never by amount or date): our job reference, B/L, booking, container, the customs declaration number, and the supplier's own job number (stored on our job the first time an invoice ties it to one: `job_supplier_ref`, per supplier). Several jobs: a person chooses. None: a task for Accounts and a drafted request to the supplier for the bill of lading or declaration number.
- **Findings** (`purchase_invoice_finding`, each with a rule id, a grade, what was seen, and the decision of the person: accepted, or overridden with a reason): `SUP.line.arithmetic` (quantity x price), `SUP.line.vat` (the VAT of a line), `SUP.line.government_fee` (a port due or customs fee is a disbursement at cost with no VAT), `SUP.total.amount` and `SUP.total.vat` (the invoice's own totals against its lines), `SUP.basis.quantity` (the same "per shipment" basis with different quantities), `SUP.vat_number.format` (the pattern in the profile of the supplier's country: `vat_number_pattern`, Saudi Arabia 15 digits starting and ending with 3), `SUP.qr.*` (the QR against the invoice, field by field), `SUP.bank.new` and `SUP.bank.changed`, `SUP.cost_not_billed`.
- **Bank details** (`supplier_bank`): an Owner or Finance enters or confirms them once. An invoice with other details is a **critical** finding that stops the invoice being posted until an Owner or Finance decides it; nothing an invoice says ever changes what is on file.
- **Supplier contacts** (`supplier_contact`, the Suppliers page under Accounts): the people a request to a supplier may go to. Only a person saves one, with an email in the right shape; MARSA never takes an address from an incoming mail. Several can be saved per supplier; the freight partner's emails on a linked invoice are offered too.
- **The request to a supplier** (for an invoice that matches no job): MARSA drafts it, a person chooses at least one saved contact (`POST /invoices/purchase/:id/request/recipients`), reads it, and sends it through the normal approval: `POST /invoices/purchase/:id/request/send` (their own mailbox, the hourly cap, the hash of what they read, one claim so a double click cannot send twice, the ApprovalGate grant). A second request about the same invoice continues the first one's thread; the supplier's reply finds the invoice by that thread, and the invoice then needs assigning. States: `draft`, `sending`, `sent`, `failed` (nothing sent twice), `cancelled`.
- **Confirming new bank details**: an Owner or Finance confirms the details printed on an invoice (`POST /invoices/purchase/:id/bank/confirm`) or types them on the Suppliers page, always with a reason once details are on file; the audit log keeps the old and the new.
- **A cost that arrived after the customer was invoiced**: a high finding "Cost not billed: SAR 460". With Accounts: *Bill it to the customer* adds the cost as a receivable at the price paid and drafts a **supplementary invoice** (`customer_invoice.supplementary`) beside the first, which stays the job's live invoice. Supplier invoices are Accounts-only, so there is no other path.
