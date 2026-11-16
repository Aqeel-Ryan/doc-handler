---
type: reference
status: current
summary: "UI writing rules: field-label style, error and preview wording, before/after examples."
aliases: ["Wording guide"]
tags: [marsa/ui]
---
# Wording

How MARSA's screens talk. Every user-facing string follows these rules; the table below lists what changed in the UI clean-up (Oct 2026).

## The guide

1. **Say what, where and what to do.** The document, the issue, where it is, and the action. Example: *Confirm 3 values on Final B/L BL-123456*, detail *Consignee, Gross weight, Port of discharge · page 1*.
2. **Describe the document, never the software.** No "MARSA was not sure", "could not tell", "a person needs to", "we think". If a cause is shown (low scan quality, day/month order unclear) it is one the system actually recorded; nothing is invented. A detail that is not stored (for example a page number) is left out, not guessed.
3. **The document is the label.** Type and number first; the file name is small and muted.
4. **Freight words are fine** (B/L, HS code, consignee, POL, POD). Internal words stay out of the UI: OCR, extraction, confidence, tenant, finding. (Where an internal value is useful to an expert it sits behind "Show details".)
5. **Sentence case, no exclamation marks, dates as 14 Oct 2026, buttons are verbs.**
6. **Same place every time.** The primary action is first in a row of actions on a page and last (right) in a dialog; "Back" is top left, names where it goes, and goes up to the page's parent (or to where a review started), never back through browser history; every action ends with a short confirmation on the next screen, not a reload.

Wording for review items lives in `apps/web/lib/words.ts` (`itemWords`, `docName`); for stored reasons in `apps/web/lib/format.ts` (`reasonText`); for audit actions in `apps/web/lib/audit-labels.ts`. The stored text in the database is unchanged.

## Before and after

| Where | Before | After |
|---|---|---|
| Today (home.ts) | Some values need a person to check them / MARSA was not sure about some values. A person needs to confirm them. | Confirm N values on <document type> <number> · <field names> · page <n> |
| Today (home.ts) | Could not tell what kind of document this is. / What kind of document is this? | Document type not identified · Select the type to continue. (Closest match: <type>.) |
| Today (home.ts) | We couldn't read one document / MARSA could not read it. You can type the values in, or try reading it again. | Enter values from <document type> <number> · <field names> |
| Today (home.ts) | This document may be on the wrong shipment / Please check this document / A person needs to look at this document. | Check which shipment <document> belongs to · <stored difference> / Check <document> · <stored message> |
| Today | Message ready for your OK | Message ready to send |
| Today (home.ts) | <You> sent a message on 14 Oct. No reply yet. | Sent on 14 Oct 2026. No reply yet. |
| Today (home.ts) | <You> approved a message on 14 Oct. The problem is still open. | You copied this message on 14 Oct 2026. The problem is still open. |
| Today | No open problems (third group, every quiet shipment) / N with no open problems | Completed · Shipments updated today with no open problems · N completed |
| Today | Look at it | Open |
| Today | Ask the <role> to fix it | Message the <role> |
| Today | Check it | Review |
| Today | N more documents to check: see all in Review | N more to review: see all in Review |
| Today | When you approve or send a message, the problem waits here until it is fixed. | After you copy or send a message, the problem waits here until it is fixed. |
| Draft message | Approve, I will send it myself | Copy |
| Draft message | Read and send | Send |
| Draft message | Approve · I'll send it myself / Copy text | Send · Edit · Copy |
| Compose | Check before sending (separate screen) | One short dialog: Send this message? |
| Compose | Review before sending | Send (opens the dialog) |
| Review screen | check this / looks right (per value) | To confirm / Confirmed / Corrected / Skipped |
| Review screen | Save my checks | Save and next |
| Review screen | Confirm values / Set the type / Check by hand / Wrong shipment? (button labels) | Review |
| Review screen | Documents a person needs to check, by shipment. | Documents with values to confirm or a type to set, by shipment. |
| Review screen | Open review items | Review |
| Review screen | Nothing is waiting for review. | Nothing to review. |
| Review screen | needs a person to check / could not be read / type unknown (document status) | To review / Enter values by hand / Type not identified |
| Review screen | Reasons under a value (model: uncertain, no valid source block cited…) | Only recorded causes in words about the document (Low scan quality around this value; Day and month order is not clear on this document). Other recorded reasons stay under Show details. |
| Review screen | a check failed (under a value) | Reported under Problems after you confirm |
| Sidebar / banner | Sandbox: messages go to you, not to customers. (top of every page) | Removed from the top of every page (Sandbox itself unchanged; the note stays inside the compose form and the send dialog) |
| Mailbox | MARSA could not read the mailbox right now. | The mailbox did not respond. Try again in a moment. |
| Mailbox | Mail … that MARSA could not link to a shipment. | Mail … with no shipment reference. |
| Shipment page | Check it → | Review → |
| Shipment page | N … (document line: number first) | Document type and number first; file name, version and date in small muted text |
| Help | Read and send. When documents don't agree, MARSA writes a message for your OK. | Review and send. … MARSA writes a draft message. You edit it, then send or copy it. |
| Help | Message ready for your OK / You approved or sent a message | Message ready to send / A message was copied or sent |
| Actions | Add the shipment (button) | Create shipment |
| Actions | Take the 2-minute tour (unchanged) | Take the 2-minute tour (box can now be closed; Help: Show the tour box again) |
| lib/i18n.ts | needsReview: 'Needs a person to check', received: 'Received', failed: 'Could not be read', notReceived: 'not received', unclassified: 'Not sure what it is yet', | needsReview: 'To review', received: 'Received', failed: 'Enter values by hand', notReceived: 'not received', unclassified: 'Document type not identified', |
| lib/i18n.ts | draftTo: 'Message ready for your OK: to {name}', draftToParty: 'the {role}', edit: 'Edit', approve: 'Approve', save: 'Save', cancel: 'Cancel', | draftTo: 'Message ready to send: to {name}', draftToParty: 'the {role}', edit: 'Edit', approve: 'Approve', save: 'Save', cancel: 'Cancel', |
| lib/i18n.ts | approved: 'Approved {at} · not sent through MARSA', copy: 'Copy text', copied: 'Copied', nothingSends: 'MARSA never sends a message by itself', | approved: 'Copied {at}', copy: 'Copy', copied: 'Copied', nothingSends: 'MARSA never sends a message by itself', |
| lib/i18n.ts | submit: 'Save my checks', | submit: 'Save', |
| lib/i18n.ts | retryExtraction: 'Try reading again', retryAll: 'Try reading again ({n})', retryFailed: 'Could not try again', slowRead: 'This is taking longer than it should.', | retryExtraction: 'Read again', retryAll: 'Read again ({n})', retryFailed: 'Try again in a moment.', slowRead: 'Still processing after 3 minutes.', |
| lib/i18n.ts | queueEmpty: 'Nothing waiting for review.' | queueEmpty: 'Nothing to review.' |
| lib/format.ts reasonText | "We think this is a <type>. Please confirm." | "Document type not identified. Closest match: <type>." / "…Select the type to continue." |
| lib/format.ts reasonText | "Automatic extraction is not configured on this environment. Enter the fields manually." | "No values recorded yet. Enter them from the document." |
| lib/format.ts reasonText | "The stored file for this document is missing from file storage, so it cannot be read." | "The file is missing from storage. Upload it again." |
| lib/format.ts reasonText | "MARSA tried to read this document several times without finishing. Check it by hand, or upload it again." | "No values recorded after several tries. Enter them from the document, or upload the file again." |
| lib/audit-labels.ts | 'shipment.deleted': 'Empty shipment deleted', | 'shipment.deleted': 'Shipment deleted',   'shipment.deletion_notified': 'Seniors alerted of the deletion',   'shipment.restored_after_delete': 'Shipment restored after deletion', |
| lib/audit-labels.ts | 'draft.approved': 'Message approved', | 'draft.approved': 'Message copied',   'draft.copied': 'Message copied', |
| lib/audit-labels.ts | 'document.review': 'Waiting for a person to check', | 'document.review': 'Values to confirm', |
| lib/audit-labels.ts | 'document.triage': 'Type unclear: waiting for a person', | 'document.triage': 'Document type not identified', |
| lib/audit-labels.ts | 'document.read_gave_up': 'Not read after several tries: sent to a person', | 'document.read_gave_up': 'No values recorded after several tries', |
| lib/audit-labels.ts | 'document.extraction_retried': 'Asked MARSA to read it again', | 'document.extraction_retried': 'Read again', |
| lib/audit-labels.ts | 'review_task.completed': 'Check finished', | 'review_task.completed': 'Review item closed', |
| lib/audit-labels.ts | 'shipment.purged': 'Old shipment deleted (retention)', | 'shipment.purged': 'Shipment removed for good', |
| components/guided/Guided.tsx | { title: 'Read and send', hint: 'You approve every message' }, | { title: 'Review and send', hint: 'You decide what is sent' }, |
| components/guided/Guided.tsx | <h1 id="step-title" style={{ marginBlock: '6px 8px' }}>Read and send</h1> | <h1 id="step-title" style={{ marginBlock: '6px 8px' }}>Review and send</h1> |
| components/guided/Guided.tsx | <b>A message is ready for your OK</b> | <b>Message ready to send</b> |
| components/guided/Guided.tsx | >Read and send</Link> : <Link href={`/shipments/${shipmentId}#draft-${f.id}`}>Read it</Link> | >Send</Link> : <Link href={`/shipments/${shipmentId}#draft-${f.id}`}>Open the draft</Link> |
| components/guided/Guided.tsx | return { tone: 'need', text: 'Needs a person to check' }; | return { tone: 'need', text: 'To review' }; |
| components/guided/Guided.tsx | Not sure what a document is? | Which document is this? |
| app/(app)/mail/preview/page.tsx | 'Reconnect needed: MARSA could not sign in to your mailbox. Check it on your Account page.' | 'Reconnect needed: the mail server did not accept the sign-in. Check it on your Account page.' |
| app/(app)/mail/preview/page.tsx | 'MARSA could not read the mailbox right now.' | 'The mailbox did not respond. Try again in a moment.' |
| app/(app)/mail/unmatched/page.tsx | Mail from the last 14 days that MARSA could not link to a shipment. | Mail from the last 14 days with no shipment reference. |
| components/account/Mailbox.tsx | {mb.last_error ?? 'MARSA could not sign in to your mailbox.'} Nothing is read until it works again. | {mb.last_error ?? 'The mail server did not accept the sign-in.'} Nothing is read until it works again. |
| components/account/ConnectImap.tsx | MARSA could not find the settings for this address. | No server settings were found for this address. |
| app/(app)/shipments/[id]/page.tsx | <Link className="small" href={`/review/${doc.id}`}>Check it →</Link> | <Link className="small" href={`/review/${doc.id}?scope=doc&from=${encodeURIComponent(`/shipments/${doc.shipment_id}`)}`}>Review →</Link> |

Arabic strings were not changed in this pass; they keep their previous wording and need a review by an Arabic speaker (see docs/plans/WHAT-I-NEED-FROM-YOU.md).

## Field labels (the names of values on a document)

One style everywhere (Review, the shipment page, the summary, messages): **sentence case**. First word capital, the rest lower case, except the fixed abbreviations below. Tests: `packages/kernel/test/labels.unit.test.ts`.

| Rule | Write | Never |
|---|---|---|
| Numbers | **no.** with the full stop: Invoice no., Booking no., Container no., Seal no., IMO no., Consignee CR no. | number, No, Nr |
| Bill of lading | spelled out in a field label: **Bill of lading no.**, Master bill of lading no., House bill of lading no. (a document's name may still say B/L, for example "Final B/L") | B/L no. |
| Quantity | Quantity | Qty |
| Ports | Port of loading, Port of discharge, Place of receipt, Place of delivery | Load port, POL, POD |
| Dates and times | ETD, ETA at port of discharge, ETA at final destination, Last free day, SI cut-off, VGM cut-off, Cargo cut-off, Documentation cut-off, Issue date | ETA POD, ETA final, Doc cut-off |
| Weights and counts | Gross weight, Net weight, Tare weight, Verified gross mass (VGM), Packages, Package type | Weight (alone, in a container: Gross weight) |
| Containers | Container no., Seal no., Size and type | Size/type |
| A list and its items | the list in the plural (HS codes, Containers, Invoice lines); one item in the singular (HS code) | |
| Slashes | none in a label (write "and") | Size/type |

**Fixed abbreviations** (always capitals): HS, IMO, ETD, ETA, SI, VGM, IBAN, CR, SCAC, CFS, CY. Everything else is spelled out.

Before and after: B/L no. → Bill of lading no.; Carrier SCAC → Carrier SCAC code; ETA port of discharge → ETA at port of discharge; ETA final → ETA at final destination; Qty → Quantity; Size/type → Size and type; Line → Line no.; Leg → Leg no.; Load port → Port of loading; Discharge port → Port of discharge; IMO → IMO no.; VGM → Verified gross mass (VGM); Tare → Tare weight; the HS code under a list of HS codes → HS code.

## The document preview

When the document cannot be shown, the area says why in plain words and always offers **Open original**; it is never left empty. Words (apps/web/lib/preview.ts): "The stored file for this document could not be found, so there is nothing to show." / "This file is not a valid PDF, or it is damaged." / "This PDF is password protected, so it cannot be shown here." / "TIFF files cannot be shown in the browser."

