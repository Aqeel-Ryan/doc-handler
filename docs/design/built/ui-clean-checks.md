---
type: record
status: stale
summary: "Last run of the UI clean-up browser checks (tools/dev/ui-clean-check.ts), 27 Oct 2026."
known-issues:
  - "Old run; BUILD-PROGRESS S8 reports later runs failing three checks"
tags: [marsa/ui, marsa/eval]
---
# UI clean-up: browser checks

Run 2026-10-27 against the dev app (cassette mode), Chrome.

- PASS: U3/U4 review list names the document, the unresolved values and the pages (Confirm 2 values on Commercial invoice INV-MVQ3U0YL)
- PASS: U4 progress for the whole set: "Item 1 of 2" (Back to Review | Item 1 of 2 | · Confirm 2 values on Commercial invoice INV-MVQ3U0YL | 0 of 2 values confirmed)
- PASS: U4 progress within the item: "0 of 2 values confirmed"
- PASS: U4 each value has Confirm, Correct and Skip for now
- PASS: U4 a skipped value is counted
- PASS: U4 Enter confirms the focused value (Back to Review | Item 1 of 2 | · Confirm 2 values on Commercial invoice INV-MVQ3U0YL | 1 of 2 values confirmed · 1 skipped)
- PASS: U4 all values confirmed: "2 of 2"
- PASS: U4 Save and next moves to the next item ("Item 2 of 2"), the same item does not restart (Back | Item 2 of 2 | · Confirm 1 value on Packing list | 0 of 1 values confirmed)
- PASS: U9 a short confirmation is shown, no full reload page
- PASS: the finished item has nothing open (never comes back)
- PASS: U4 Back returns to the previous item
- PASS: U4 summary: "1 items reviewed, 1 skipped" (Skipped for now. It stays in Review. | Dismiss | Review finished | 1 item reviewed, 1 skipped | Skipped items stay in Re)
- PASS: U4 summary has a button back to where the user came from
- PASS: U6 confirming "123" saved; an HS problem names code, document and digits (HS code 123 on Commercial invoice has 3 digits; expected 4, 6, 8 or 12)
- PASS: U6 the problem is listed under Problems on the shipment
- PASS: U3 Today card: document, what is unresolved, one primary action "Review"
- PASS: U3 greeting follows local time and changes by itself across a boundary (11:59:50 → 12:00) (Good morning, Sales → Good afternoon, Sales)
- PASS: U3 greeting follows local time and changes by itself across a boundary (16:59:50 → 17:00) (Good afternoon, Sales → Good evening, Sales)
- PASS: U3 greeting follows local time and changes by itself across a boundary (04:59:50 → 05:00) (Good evening, Sales → Good morning, Sales)
- PASS: U3 the browser time zone is saved to the profile (Asia/Calcutta)
- PASS: U3 third group is "Clear today" with its subtitle and pill
- PASS: U3 Clear today lists a shipment updated today with no problems, not an older quiet one
- PASS: U3 the tour box shows with a close button
- PASS: U3 closing the tour box is saved on the server (survives a reload)
- PASS: U3 …and in a different browser session too (not browser storage)
- PASS: U3 Help: "Show the tour box again" brings it back
- PASS: U7 New shipment offers every field of the shipment record
- PASS: U7 only the reference is required
- PASS: U7 after Create the same page shows the shipment (New shipment | Only the reference is required. Documents are added on the next screen, and the other values can also be read from them. | Shipment created. | Shipment reference | MARSA-UI-MVQ3U0YL-N |)
- PASS: U7 the saved record has every value
- PASS: U7 Edit makes every value editable in place (9 controls) (9)
- PASS: U7 Save keeps the change
- PASS: U7 Cancel discards
- PASS: U5 a draft shows three actions: Send, Edit, Copy (Send | Edit | Copy | MARSA never sends a message by itself)
- PASS: U1 draft heading reads "Message ready to send"
- PASS: U5 the form has From, To, Cc, Bcc, Subject, Message and Attachments
- PASS: U5 From is the connected mailbox
- PASS: U5 address chips are validated
- PASS: U5 chips: several addresses at once (comma and semicolon) (3)
- PASS: U5 attachments come from this shipment's documents, with a size limit shown (1 attached, 3 KB of 18.0 MB)
- PASS: U9 after Save: back on the shipment with a short confirmation
- PASS: U5 Save keeps the draft
- PASS: U5 the saved draft comes back
- PASS: U5 the one dialog lists From, To, Cc, Bcc, Subject and attachments (Send this message? | From | sales.a@marsa.local | To | customer@client.test | Bcc | shipper@shipper.test, agent@forwarder.test | Subject | MARSA-UI-MVQ3U0YL-M: Packages differ | Attachments | 05_packing_list.pdf (3 KB) |)
- PASS: U5 Sandbox note in the dialog
- PASS: U5 new-recipient warning with a tick; Send disabled until ticked
- PASS: U9 after Send: back on the shipment with a short confirmation
- PASS: U5 the message landed in owner@marsa.local (Sandbox) once (7 → 8)
- PASS: U5 what was shown was recorded: Bcc and the attachment ({shipper@shipper.test,agent@forwarder.test}|1|sent)
- PASS: U5 Copy puts the text on the clipboard
- PASS: U5 Copy records "Copied" in the timeline
- PASS: U1/U5 Copy moves it to Waiting on others: "You copied this message on <date>. The problem is still open."
- PASS: U8 a Sales manager has Delete in the "More" menu but no Archive
- PASS: U8 Delete is disabled until a reason and the typed reference are given
- PASS: U8 a reason under 10 characters keeps Delete disabled
- PASS: U8 a wrong reference keeps Delete disabled
- PASS: U8 the dialog says deleting overrides the retention period
- PASS: U9 after Delete: back to All shipments with a short confirmation
- PASS: U8 the deleted shipment is gone from All shipments
- PASS: U8 it is in Recently deleted for the person who deleted it, with Restore
- PASS: U8 a direct link to the deleted shipment is 404
- PASS: U8 alerts never appear on Today
- PASS: U8 the sidebar has Alerts, below Review, with an unread count (Alerts 1)
- PASS: U8 the Owner gets an alert: "<Name> deleted <ref> on <date>. Reason: <reason>." (Sales A (dev) deleted MARSA-UI-MVQ3U0YL-D on 27 Oct 2026. Reason: Entered by mistake while testing Restore Mark as read)
- PASS: U8 the alert has Restore and Mark as read; the page has Unread/All and Mark all as read
- PASS: U8 Mark as read removes it from Unread
- PASS: U8 …and it is still in All, marked read (stored per user on the server)
- PASS: U8 the Owner sees every deleted shipment
- PASS: U8 Restore from the alert brings the shipment back
- PASS: U8 Archive (Owner) archives
- PASS: U8 Restore (Owner) restores an archived shipment
- PASS: U8 All shipments has a row action
- PASS: owner @ 1360px: no sideways scrolling on 10 screens
- PASS: owner @ 390px: no sideways scrolling on 10 screens
- PASS: sales.a @ 1360px: no sideways scrolling on 10 screens
- PASS: sales.a @ 390px: no sideways scrolling on 10 screens
- PASS: no console errors in any run

77 of 77 passed.