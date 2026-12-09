# Public freight-document corpus (local only, not in git)

Fetched by `pnpm corpus:fetch-public` (`tools/dev/fetch-public-corpus.ts`). Every file, its URL, pinned revision,
sha256, licence status and checks is in `manifest.json`. Nothing here is wired into tests, the golden gate or
the pipeline. **No file here has been sent to a model or OCR service.** Whether public court records count as
"test documents" under D-08 is an open decision, not settled by this corpus.

## bol-bench/ (Hugging Face `sleepyheeler/bol-bench`)
- Synthetic bills of lading, Apache-2.0 (confirmed on the dataset card). Revision pinned in the manifest.
- 25 PDFs. Only 12 are ocean (`ocean-classic`, `ocean-modern`, `house-nvocc`); `vics-straight`, `ltl-freight` and
  `hazmat` are US trucking BoLs (`ocean_freight: false`).
- Condition comes from each row: 13 digital, 7 scan, 5 fax. Scans and faxes have no text layer.
- `bol-NNN.expected.json` is that PDF's row from `data.jsonl`, unchanged.

## ocr-baseline/ (Hugging Face `Timokerr/OCR_baseline`, `Logistics/` only)
- 9 bills of lading (ocean) and 8 transport orders (not in the MARSA catalogue), each with a ground-truth JSON.
  `reduced_size/` was skipped. No PDF has a text layer (all image-only).
- Licence: the dataset card states none. All 17 PDFs and 10 of 17 ground-truth files are byte-identical to
  `bench_documents/Logistics/` in GitHub `ArbitrHq/ocr-mini-bench`, which is MIT. Those are recorded as
  `MIT (via GitHub repo)`, **unconfirmed**: the repo does not say whether MIT was meant to cover the documents.
- 7 ground-truth files differ in content from the GitHub copy (listed in the manifest). Their licence is
  recorded as "none stated". Which copy is correct has not been checked.
- Nothing states whether these documents are real or synthetic (`synthetic: "unknown"`).

## freightproof/ (getfreightproof.com China demo set): NOT FETCHED
- Fictional companies, on a commercial site run by Infinite Library SAS.
- The fetch stopped at the terms page: `https://getfreightproof.com/terms` failed with a TLS error
  ("wrong version number"). The samples were not downloaded and the terms are not summarised here yet.
  No other URL was tried. Once the terms can be read, summarise what they say about reusing the samples here.

## freightparse/ (public court-record documents, real companies)
- `z17.pdf`: Hong Kong invoice + packing list. Footer: Case 24-11967-JKS Doc 1586-2, pages 4–5 of 121.
- `z19.pdf`: Shanghai invoice + packing list. Footer: Case 24-11967-JKS Doc 1859-2, pages 6–9 of 346.
- Both have a text layer, and both print container numbers (marked ocean). **Real party data:** treat as
  sensitive even though public.
- `z19_lines.csv` is FreightParse's own extraction of z19, for reference only. **It is not ground truth.**
- Licence: none. These are public US court records; rights in the underlying commercial documents are not stated.
- z18.pdf (air shipment) was deliberately skipped.

### Getting the full exhibits (not fetched)
Case 24-11967 (JKS), *In re Big Lots, Inc., et al.*, US Bankruptcy Court, District of Delaware. It was later
captioned Former BL Stores, Inc. and converted to Chapter 7.
- Free: the claims agent's case site, Kroll Restructuring Administration, at `https://cases.ra.kroll.com/biglots`
  (Doc 1586 and Doc 1859). One listing shows Kroll's agent role terminated on 2025-11-10, so the site may be
  incomplete or offline. This has not been checked.
- Paid: PACER, Delaware Bankruptcy Court docket 1:24-bk-11967.

## Checks run (all local)
- HTTP 200, non-zero size, and magic bytes matching the extension for every file.
- ISO 6346 (`packages/kernel` `checkContainerNumber`) on the 24 container numbers in bol-bench ground truth and
  the 4 printed in z17/z19: all pass.
- pdf.js text layer (via `@marsa/platform` `PdfTextLayerOcr`): page count and whether text extracts are stored
  per PDF in the manifest (`pages`, `text_layer`).
