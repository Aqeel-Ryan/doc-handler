# Brief: realistic-length customer-side mail for COST measurement (unit economics, 12 Dec 2026)

This is the ONLY file the writer reads besides `docs/DECISIONS.md`. The mails are used to measure what a model call costs, so LENGTH AND SHAPE MATTER MORE THAN ANYTHING: write mail as a real office writes it, not as a short test.

## Length and shape rules (apply to every mail)
- Subject lines as real people write them (RE:, FW:, ticket numbers).
- Body: greeting, the content, a real signature block (name, title, company, phone, address, website, 4 to 9 lines), and a legal/confidentiality/environmental disclaimer of 500 to 1,200 characters on most company mail.
- Replies carry QUOTED HISTORY: 2 to 6 earlier messages quoted below ("On Tue, 3 Nov 2026 at 09:14, Name <addr> wrote:" and ">" lines, or an Outlook-style From/Sent/To/Subject block), each with its own signature and disclaimer. Total length of such a mail: 4,000 to 12,000 characters.
- A first-contact enquiry: 1,500 to 4,000 characters including signature and disclaimer.
- A newsletter or marketing mail: 4,000 to 10,000 characters (headlines, paragraphs, link lists, footer, unsubscribe text).
- Attachments: for each, give filename, mime, sizeBytes (realistic: a PDF 80,000 to 900,000; a signature image 6,000 to 40,000; a spreadsheet 15,000 to 120,000) and, where it carries content a person would read (a cargo list, a packing list, a rate table), `text` with that content (400 to 3,000 characters).
- English only (decision 52). Every company, person, address, phone and figure is invented. Addresses use `.example` or `.test`. No real company or carrier names.

## What to write (42 mails, one JSON array)
Group `ordinary` (8): 2 supplier invoices with remittance text, 1 internal staff notice, 1 automatic system/delivery notice, 1 customs-authority style notice, 3 other business mails (a meeting, an HR/leave note, a vendor offer).
Group `newsletter` (5): industry newsletters and carrier-style service notices, long.
Group `possible` (3): vague mails that might be a request for a price (a customer wondering about "options to move machinery next quarter", a reply that mentions "rates?" in the middle of other things, a forwarded chain with a question at the bottom).
Group `sea_fcl` (4): requests for a price on full containers (20GP / 40HC, counts, ports, incoterm, ready date, cargo, weight), written differently: formal letter, one-liner plus a long signature and quoted history, request inside a forwarded chain, a request whose cargo list is in the attachment text.
Group `sea_lcl` (4): shared container (cbm, kg, packages), including one with a packing list attachment.
Group `air` (4): airfreight (kg, dimensions, pieces, urgency), including one with a pallets table in the attachment.
Group `reefer` (2) and `dg` (2): temperature-controlled cargo (set point, commodity) and dangerous goods (UN number, class, packing group, MSDS mentioned).
Group `incomplete` (4): requests that miss important facts (no weight, no destination port, no ready date, unclear incoterm). Two of them as a PAIR: item `incomplete_r1` is the first vague request; items `incomplete_r2a` and `incomplete_r2b` are the customer's answers to our question (r2a answers only part, r2b completes it); each answer quotes our question and the earlier mail below.
Group `customer_answer` (6): the customer's answer to a sent quotation: 2 accept, 2 negotiate (asks for a lower price or different terms, with reasons), 2 decline (one polite with a reason, one terse). Each quotes our quotation mail (with a charges table in text) below the answer.

## The file
Output: `docs/records/blind-drafts/cost-a.json`, a JSON array. Each object, exactly these keys:
```
{
  "id": "ca01",                 // ca01 .. ca42
  "group": "sea_fcl",           // one of the group names above
  "mailbox": "common",          // common or personal
  "from": { "name": "...", "address": "...@....example" },
  "to": ["..."], "cc": [],
  "subject": "...",
  "date": "2026-11-12T09:14:00Z",
  "text": "the full plain-text body INCLUDING signature, disclaimer and quoted history",
  "attachments": [ { "filename": "...", "mime": "...", "sizeBytes": 0, "text": "optional content" } ],
  "note": "one sentence: what this mail is (for the cost report only)"
}
```
When done, list the count per group and the character count of the shortest, median and longest `text`.
