# Brief: realistic-length partner-side mail, a long thread and WhatsApp chats, for COST measurement (unit economics, 12 Dec 2026)

This is the ONLY file the writer reads besides `docs/DECISIONS.md`. The mails are used to measure what a model call costs, so LENGTH AND SHAPE MATTER MORE THAN ANYTHING: write as a real office writes, not as a short test.

## What a partner reply is
A freight forwarder (our customer company) asked a freight partner (shipping-line agent, airline agent, trucker, consolidator) for a price on one lane. The partner answers by email, usually with a signature block (4 to 9 lines), a disclaimer (500 to 1,200 characters), and the forwarder's original request QUOTED below (the original request is 1,000 to 2,500 characters with its own signature). A partner reply is 2,500 to 8,000 characters in all. English only (decision 52). Everything invented; `.example` / `.test` addresses; no real company or carrier names.

## What to write (24 items, one JSON array)
Group `partner_text` (6): plain-text price answers, written differently: 2 sea FCL (one all-in price, one with ocean freight and local charges listed separately), 1 sea LCL (per cbm with minimums), 2 air (per kg with breaks, surcharges), 1 road. Give the lane in `lane`.
Group `partner_partial` (2): a reply that quotes only PART of the route (price to the transhipment hub only, or only the origin charges; the rest "to follow" or "by the local agent").
Group `partner_table_pdf` (2): a short cover mail, with the rate sheet as an attachment: `attachments[0].text` is a rate table of 1,500 to 3,500 characters (a multi-line table with pipes or aligned columns, several lanes, surcharges, validity). One is a single page, one several pages (about 5,000 characters of table text across `Page 1`, `Page 2`, `Page 3` markers).
Group `partner_sheet` (1): cover mail plus a spreadsheet attachment whose `text` is rows as tab-separated lines (about 40 rows).
Group `partner_revision` (1): a short mail revising an earlier price ("our earlier quote is withdrawn, new rate is ...") quoting the earlier reply.
Group `thread` (1): ONE item that is a LONG THREAD of 16 mails about one RFQ: customer enquiry, our request to two partners, partner A reply, partner B reply, customer questions, our answers, partner A revises the price at mail 12, our quotation to the customer, customer questions about a charge, final acceptance. In this item `thread` is an array of 16 objects `{ from, to, date, subject, text }`; each `text` quotes the one before it in the style real mail clients do for the first 6 mails, then only the last two quoted blocks after that (2,000 to 6,000 characters each in total).
Group `whatsapp_enquiry` (2): a WhatsApp chat between a customer and the forwarder's customer line that ends up as a request for a price (8 to 14 short messages, with typos, voice-note placeholders "[voice note 0:23]", a photo placeholder "[image: packing list]", a forwarded location). `chat` = array of `{ from: "customer"|"agent", at, text }`.
Group `whatsapp_status` (2): a customer asking "where is my quote / status of RFQ-2026-1234?" in 3 to 6 messages, with greeting noise.
Group `whatsapp_staff` (2): a coordinator's staff-line message (e.g. "what is waiting for me", "show RFQ-2026-1234 partner replies", "approve nothing, just tell me which quotes are late"), 1 to 3 messages each.
Group `aqeel_questions` (6): questions a coordinator or manager types to an in-product assistant: 2 short ("how many RFQs are waiting on partners?"), 2 that need data looked up ("which partners have not answered RFQ-2026-1187 and what did they quote last time on Jebel Ali to Mombasa?"), 2 longer, chatty, with context. Field `text` only.

## The file
Output: `docs/records/blind-drafts/cost-b.json`. Each object has `id` (`cb01`..`cb24`... number them in the order listed), `group`, and:
- mail groups: `mailbox`, `from {name,address}`, `to`, `cc`, `subject`, `date`, `text` (full body with signature, disclaimer and quoted original), `attachments [{filename, mime, sizeBytes, text?}]`, `lane { mode: "FCL"|"LCL"|"air"|"road", origin, destination }`, `note` (one sentence);
- `thread`: `subject`, `thread [...]`, `note`;
- whatsapp groups: `chat [...]`, `note`;
- `aqeel_questions`: `text`, `note`.
Realistic sizes: PDFs 80,000 to 900,000 bytes; spreadsheets 15,000 to 120,000. When done, list the count per group and the character count of the shortest, median and longest mail `text`.
