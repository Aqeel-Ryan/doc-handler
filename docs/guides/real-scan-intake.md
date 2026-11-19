---
type: guide
status: current
summary: "How to bring real scans and phone photos into MARSA's private test corpus: folder layout, answer-key format, redaction checklist, and how to measure OCR quality."
aliases: ["Real-scan intake", "Real scans"]
tags: [marsa/eval, marsa/ocr]
---
# Real-scan corpus: intake

Real documents are the only honest test of "can MARSA read a skewed phone photo with a stamp over the text". This is how to add them **safely**. The rules first:

- **No model ever sees them.** Only the OCR service running on your own machine reads them (D-08, D-33). The tool refuses an OCR address that is not on this machine, and a test fails if the real-scan folder is ever added to the list a model may read.
- **They are never committed.** `fixtures/real-scans/` is ignored by git. To share the corpus with the team it goes to the private me-central1 bucket (`pnpm data:manifest` then `pnpm data:push`; see [[docs/guides/running-locally]]). Grant access per person.
- **Written permission** from the company that owns each document, recorded in the batch.

## Folder layout

```
fixtures/real-scans/
  <batch>/                       one batch = one source and one day, e.g. customer-a-2026-11
    batch.json                   who gave them, permission, redaction checklist, one entry per file (made by the tool)
    <batch>-001.jpg              the file (photos have their location removed; the tool numbers them)
    <batch>-001.truth.json       the answer key you fill in
    <batch>-002.pdf
    <batch>-002.truth.json
```

## Step by step (Mac)

1. Put the raw files in any folder, e.g. `~/Desktop/scans-to-add`. PDF, JPEG, PNG, TIFF. iPhone HEIC: export as JPEG first (Photos app, File > Export, or share as "Most compatible").
2. **Redact first** (checklist below), on copies. Keep the originals somewhere private.
3. `pnpm real:intake ~/Desktop/scans-to-add --batch customer-a-2026-11 --source "Customer A" --collected-by "Your Name"`
   The tool numbers the files, skips duplicates, removes GPS and camera details from photos **without changing the picture** (it keeps the rotation flag so the photo still opens upright), measures skew, guesses scan vs photo, and writes an empty answer key beside each file. Run it again with more files for the same batch and it adds them (and re-opens the checklist for the new ones).
4. Fill in each `*.truth.json` (format below).
5. Open `batch.json`: fill `permission.from` and `permission.on`, tick each redaction item to `true`, set `redaction.complete` to `true`, add your name and today's date.
6. `pnpm real:check` lists anything still missing. A batch that is not ready is skipped by the measuring step.
7. `pnpm real:eval` reads every ready file with the local OCR and scores it. It prints a summary and writes aggregates only (no file names, no values) to [[docs/REAL_SCAN_REPORT]].

## Answer-key format (`<id>.truth.json`)

```json
{
  "schema": 1,
  "doc_type": "packing_list",
  "languages": ["en", "ar"],
  "capture": { "kind": "phone_photo", "difficulty": ["skew", "stamp_over_text", "low_light"] },
  "fields": {
    "parties.shipper_name": "Hajar Ceramics Trading LLC",
    "cargo.gross_weight_kg": 44200,
    "cargo.containers[0].number": "MSKU4471880"
  },
  "expect_review": false,
  "notes": "optional, never put personal data here"
}
```

- `doc_type`: one of the document types in [[docs/reference/DOCUMENT-FIELDS]] (packing_list, commercial_invoice, final_bill_of_lading ...).
- `languages`: what is printed on it. A mixed Arabic/English document lists both.
- `capture.kind`: `scan`, `phone_photo`, `fax`, `screenshot` or `digital_pdf`. `difficulty`: short words for what makes it hard (skew, blur, low_light, shadow, stamp_over_text, handwriting, fold, glare, cropped, multi_page).
- `fields`: the field path from [[docs/reference/DOCUMENT-FIELDS]] and the value **exactly as printed** (numbers as numbers). Only fields that are actually on the document; leave out the rest. Containers and lines use `[0]`, `[1]`.
- `expect_review`: true if a careful reader would still flag it (cut off, illegible).

How a value is scored: **exact** = found in the OCR text ignoring case, spacing, punctuation and Arabic-Indic digits; **near** = found after forgiving look-alike confusions (O/0, I/1) or one small slip, the kind a person would still recognise; **missing** otherwise. The report splits by scan vs photo, language, what made it hard, and field, so you can see *where* reading fails.

## Redaction checklist

Tick these in `batch.json` (`redaction.checked`) once true for **every** file in the batch:

| Item | What to do |
|---|---|
| `individuals` | Cover names, signatures, phone numbers and emails of private individuals (drivers, staff, consignee contacts). **Company names stay**: they are what MARSA has to read. |
| `ids` | Cover passport, national ID, driver licence and any personal tax number. |
| `bank` | Cover bank account, IBAN, card and payment details. |
| `location` | Phone photos can carry GPS. The intake tool removes it; confirm `metadata_removed` is `true` for each photo in `batch.json`. Screenshots and PDFs from a phone can name the device: skim them. |
| `permission` | The owning company agreed in writing to use for testing. Who and when go in `permission`. |
| `no_model` | You understand these files are never sent to an AI model or any outside service. |

Cover with a solid box, not blur (blur can be reversed). Do it on a copy, before the file enters the folder. `pnpm real:eval` also scans what the OCR read for things that look like an email, phone number, IBAN, card number or the word "passport" and tells you which file to look at again. That is a hint, not a guarantee: a person must look.

## What this does not tell you

It measures OCR reading. How well MARSA turns that text into the right *fields* on real documents is a separate run that needs a model, and is blocked until D-08 (data residency for model processing) is decided for these files.
