---
type: guide
status: current
summary: "Editable email templates: a person's own over the company's (lockable by an Owner or Manager) over the system default, fixed merge fields per email type, history and audit, and what is and is not wired yet."
known-issues:
  - "Only three email types have templates so far: the request for documents (document_request), the reminder for documents still missing (document_followup) and the handover introduction (handover_intro). Every other email MARSA drafts (partner requests, quotations, booking confirmations, chasers, status updates, truck requests, invoices, payment reminders, supplier requests, amendment and fee notices) is still written by the code and is unchanged. Each needs its fields listed in email-templates/kinds.ts, its default written as data, and its drafting code switched to composeFromTemplates; the unit test that pins each default to the code's wording shows when they differ."
  - "The 'also hand over outside MARSA' introduction (outsideIntro) and the document requests made by Operations' own pass (ops.ts) and by expected documents (phase9) are still the code's wording."
  - "No email body is written by an AI today (Haiku only labels replies), so the rule that an AI draft must keep a template's fixed wording has nothing to apply to yet. What is recorded is which template and version wrote each draft (job_message.spec.template, and an audit entry when a person switches template); nothing is written to the AI decision trail because no model was involved. When AI drafting is added it must start from composeFromTemplates and fill only the free-text fields."
  - "An email is sent as plain text. Arabic is right to left in the editor and the preview; in the sent mail the text is what the person approved and the recipient's mail program lays it out. There is no HTML part."
  - "Default CC is a list of people registered in the company, checked when it is saved. The job's own contacts are added on the draft, never from a template."
  - "The merge fields eta, container_numbers and port_of_discharge are filled only when MARSA holds them for the job; otherwise they are empty (never invented). They are not required."
  - "The older company-wide notification_template table (status_update and payment_reminder) is separate and still works; it is not part of these layers."
tags: [marsa/workflow, marsa/ops]
---
# Email templates

Code: `packages/module-workflow/src/email-templates/` (`kinds.ts` the email types, their fields and the system defaults as data; `render.ts` validation and substitution; `engine.ts` layers, saving, locking, history, drafting; `draft.ts` preview and the Template dropdown), `apps/api/src/modules/settings/email-templates.controller.ts`, migration 0135. Screens: Settings > Email templates, and the Template dropdown on a draft.

**Layers, most specific first.** The person's own template, then the company's, then the system default. An Owner or Manager can **lock** a company template (legal wording, a disclaimer): a locked one wins over everyone's own, and saving one's own for it is refused. A person can reset their own (back to the company's or the default); an Owner or Manager can reset the company's. Each language (English, Arabic) is its own template. The system default is shipped as data in `kinds.ts`; the drafting code keeps the same wording as its fallback and `email-templates.unit.test.ts` fails if they differ, so nothing a customer receives changes until a template is edited.

**What a template holds.** Subject, body, a signature block, and a default CC list. Signature: the company's when its template is locked, otherwise the person's own (Settings, kept per person), otherwise the template's. A thread keeps its `Re: ...` subject whatever the template says.

**Merge fields.** `{{name}}`, a fixed list per email type shown in the editor (customer name, job number, job number with booking and B/L numbers, B/L number, booking number, container numbers, ETA, port of discharge, sender name, sender role, company name, and per type the requested documents, or who takes over). Substitution is text only: nothing is run, a value that looks like a field or like code stays as it is, and a field only ever holds what the drafting code already knows about the job, read as the person (so nothing they cannot see). Saving refuses an unknown or misspelled field and braces that do not close, naming the nearest real field and listing them all.

**A required field left empty.** If a template uses a required field (job number, company name, the list of requested documents) and it has no value, the draft is still made but is marked and cannot be sent: the Send route says which field is empty. Editing the draft's text clears the mark (the person has read it and filled it in).

**What did not change.** Every email is a draft a person approves on the Send route (ApprovalGate, the content hash they read), sent from their own mailbox in the job's thread. Recipients are the job's customer and its contacts, not the template's. A template can only be edited, read or listed for an email type whose module the company has (the handover introduction is Core); another module's types answer 403 `module_not_licensed`. A person's own templates and history are theirs alone (no one else, an Owner included, can read them); the company's can be read by the company's people and written by an Owner or Manager; another company sees nothing.

**History.** Every save, reset, lock and unlock is a row in `email_template_version` (who, when, what) and an audit entry; a reset keeps the history. Migration 0135's rollback refuses while any template, version or signature exists.

Tests: `email-templates.unit.test.ts`, `email-templates.db.test.ts`, `rollback-guards.db.test.ts` (0135).
