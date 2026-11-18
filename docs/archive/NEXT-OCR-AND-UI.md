---
type: plan
status: archived
summary: "Oct 2026 owner brief: OCR sidecar, Haiku extraction, dual read for scans, demo-shaped UI. Built; code comments still cite it."
tags: [marsa/ocr, marsa/ui]
---
# Next slice: scanned-document OCR, then the demo-shaped UI

Owner decision (Oct 2026): most real documents will be scans and phone photos, so image OCR is
now the priority, ahead of further PDF work. Cheap and reliable beats clever. Do the work in the
order below and show the owner each slice running before starting the next.

Real test inputs are in `fixtures/scans/` (five phone/screenshot photos of bills of lading).
`scan-9492-globelink-bl.jpeg` is the same B/L as `test-corpus/documents/08_final_bill_of_lading.pdf`,
so its expected values already exist in `test-corpus/ground-truth.json`.

## Decisions already made (do not reopen without telling the owner)

1. **Extraction model: Haiku-class, not Opus.** Set `LLM_EXTRACT_MODEL=claude-haiku-5-5` in
   `.env.example` (it is currently `claude-opus-5-5`). Opus is not on the hot path. It may be an
   opt-in escalation for review-queue items only, if the bake-off shows Haiku is not enough.
2. **OCR sits behind the existing `OcrProvider` port** (`packages/kernel/src/ports.ts`).
   Today images and text-less PDFs return `needsOcr: true`. Add an image provider that returns a
   real `LayoutDoc` (`source: 'ocr'`, normalised `BBox`, `dir`, reading-order `line`).
   Nothing downstream changes.
3. **Self-hosted open-source OCR for the pixel-to-text step.** Candidates: PaddleOCR (preferred,
   Arabic and layout support), Surya, Tesseract. Run it as a sidecar service in `docker-compose.yml`
   behind an HTTP adapter. Cost per page is zero and nothing leaves our infrastructure, which
   closes the OCR half of D-08 (data residency). Azure Document Intelligence stays an optional
   adapter, not the default. Package names, image names and Arabic quality are **unverified**:
   check them before relying on them.
4. **Preprocess before OCR** (`sharp`): apply EXIF orientation, grayscale, contrast normalise,
   deskew, downscale oversized phone photos. Try perspective correction only if the bake-off shows
   it matters. Preprocessing usually moves accuracy more than the engine choice does.
5. **The LLM remains a locator** (D-07): it copies values verbatim from OCR blocks and cites block
   ids. Code verifies and assigns confidence. Do not change this.

## Slice 1: bake-off (do first, report before building the adapter)

> [!note] Changed (owner, Oct 2026)
> No three-way bake-off. Pick the single best self-hostable engine
> from public benchmarks (PaddleOCR PP-OCRv5, see [[docs/plans/OCR-BAKEOFF]]), run only that engine, report
> field-level results and move on. Evaluate a second engine only if the first one fails on
> container numbers, B/L numbers or weights.

- `scripts/ocr-bakeoff.ts`: runs each candidate engine over `fixtures/scans/*` plus generated
  variants (rotated 90 and 180, skewed 5 to 10 degrees, downscaled, JPEG quality 40).
- Score at **field level** on the critical fields: B/L number, container number, seal, consignee,
  shipper, gross weight, volume, package count, HS code, vessel/voyage, dates.
  Write expected values into `fixtures/scans/expected.json` (the owner confirms them).
- Output [[docs/plans/OCR-BAKEOFF]]: accuracy per engine per field, seconds per page, image size, and a
  recommendation. Pick the engine on this data. Keep the losers behind the port.

## Slice 2: image `OcrProvider` plus fault checking

- Implement the winning engine as `ImageOcr`. Route `image/*` and text-less PDFs to it. Rasterise
  scanned PDF pages. Keep `PdfTextLayerOcr` for digital PDFs.
- Fault checking has three layers. All three must exist:
  1. **Deterministic validators** (existing Tier A): ISO 6346 check digit, IMO, dates, arithmetic.
     An OCR misread of a container number must surface as a finding or a review task, never pass.
  2. **Dual read for scan-sourced documents:** a second, independent Haiku vision call on the
     original image for the critical fields only. If the OCR-derived value and the vision value
     differ, confidence goes to 0 and a `ReviewTask` is created. The vision read is a cross-check
     only. It never becomes the stored value, because it has no block ids and no provenance.
  3. **Existing gate:** all critical fields at or above 0.95 auto-apply, otherwise `ReviewTask`.
     Scans will fail the gate more often. That is correct. Target under 40 seconds per review.
- Record cassettes for the scan fixtures so CI replays them. The golden Argus test must stay green.
- Review screen: show the image with the cited bbox highlighted (generalise `PdfViewer.tsx`).

## Slice 3: UI to match `docs/design/marsa-demo.html`

The owner's screen recording is of `docs/design/marsa-demo.html`. Open it and match the arrangement.
Current `apps/web/app/shipments/[id]/page.tsx` is a different layout. Target:

- **Left rail (dark):** brand and tenant name, "Open files" with a count, a list of shipments
  (reference, party, ETD or status, coloured status dot), and a footer line "Mailbox connected,
  synced HH:MM" (show "Manual upload" until Phase 2 ingestion exists).
- **Header strip:** reference, port pair with UN/LOCODEs, FCL/LCL and equipment, vessel and ETD on
  the right. Below it the cut-off strip (SI cut-off, VGM, CY gate-in, Customs), the next deadline
  in amber, and on the right "No open findings" or "N blocking finding(s) · SI cut-off in Xh".
- **Left column, "Documents received":** header "N of M expected". One card per document with its
  state: Summary built (booking confirmation), Checking... with a thin progress bar, "7 of 7
  match" (green), "1 mismatch" (amber card). Expected-but-missing documents listed greyed out.
- **Right column, "Shipment reference":** "Every later document is checked against this" and a
  field count. Rows: Shipper, Consignee, Goods description, HS code, Packages, Gross weight,
  Containers. Row states: pale green with a tick when every document agrees, amber with the
  conflicting value shown on the right ("480 on packing list"). Monospace for codes and numbers.
- **Finding card under the reference:** title ("Package count does not match"), badges
  (Blocking, Confidence 0.97), one row per document with its value and page (the odd one in amber
  monospace), then Owner, Fix by (a time relative to the cut-off), If unresolved (cost, from the
  rule's `cost_if_unresolved`).
- **Draft message card under the finding:** "Draft message to <person>", channel line
  ("WhatsApp · mirrored to email"), the generated text. Buttons: edit, approve. **Nothing sends
  itself.** Until Phase 2, "approve" marks the draft approved and offers copy-to-clipboard. Do not
  integrate WhatsApp or email sending in this slice.
- Keep Today and Review queue screens working. Only the shipment view changes shape, plus the
  shared left rail. Keep the existing i18n and RTL support.

## Out of scope for this slice

Email and WhatsApp ingestion, the cadence engine, and any real sending (Phase 2). Rules R9 and
above. Moving any real customer document through the external LLM: D-08 is still open, so use
test and sample documents only.
