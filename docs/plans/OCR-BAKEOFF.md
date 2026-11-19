---
type: plan
status: current
summary: "Plan for evaluating PaddleOCR as the self-hosted OCR engine; `pnpm ocr:bakeoff` fills the empty results section."
known-issues:
  - "DECISIONS D-06 still recommends Azure Document Intelligence. The owner brief in docs/archive/NEXT-OCR-AND-UI chose self-hosted OCR sidecars instead (services/ocr, OCR_ENGINE=paddle-server in .env.example), but no later D-number says so"
tags: [marsa/ocr, marsa/eval]
---
# OCR bake-off

Slice 1 of [[docs/archive/NEXT-OCR-AND-UI|NEXT-OCR-AND-UI.md]]. Picks the self-hosted engine for `ImageOcr`.

## Recommendation

_Pending the run below._

## Method

- **Inputs:** the five images in `fixtures/scans/`, each in six variants (original, rotated 90°,
  rotated 180°, skewed 7°, downscaled 50 %, JPEG quality 40), each sent raw and through
  `preprocessImage()` (`packages/platform/src/ocr/image-preprocess.ts`).
- **Score:** for each critical field in `fixtures/scans/expected.json`, is the printed value
  present in the OCR text? The LLM only copies values out of OCR blocks (D-07), so this is the
  ceiling on extraction accuracy for that engine. Codes (B/L, container, seal, HS, voyage) are
  compared with spaces and punctuation removed; other fields after case and punctuation folding.
  A code read with exactly one wrong character counts as "near": the extraction would be wrong,
  and the check-digit validators and the dual read have to catch it.
- **Expected values are not yet owner-confirmed** (`"confirmed": false`).
- **One engine, not a three-way bake-off** (owner change, Oct 2026). The engine was picked from
  public benchmarks, and only that engine is run here. A second engine is evaluated only if this
  one fails on container numbers, B/L numbers or weights.
- **Engine: PaddleOCR 3.7, PP-OCRv5 `server` detection + `mobile` recognition**, sidecar
  `ocr-paddle`. Why: it is the strongest *pixel-to-text* engine that runs CPU-only in a 4 GB
  container. It has built-in page-orientation and text-line-orientation classifiers, which suit
  rotated and skewed phone photos, and a dedicated Arabic recognition model
  (`arabic_PP-OCRv5_mobile_rec`, 81.3 % on Paddle's own Arabic test set, +22.8 points over v3).
  Engines that score higher on Arabic in 2026 benchmarks (PaddleOCR-VL, Surya 2) are
  vision-language models. They need a GPU or a VLM server and are generative, so they are ruled
  out for the same reasons as Surya below. Tesseract trails PaddleOCR on photographed documents in
  every comparison found. Reproduce with
  `docker compose --profile ocr up -d --build ocr-paddle && pnpm ocr:bakeoff --engines paddle-server`.
- **Arabic is not measured yet.** All five fixtures are English-only B/Ls, and the sidecar loads
  only the Latin recognition model. Arabic needs `arabic_PP-OCRv5_mobile_rec` in a second process
  (one pipeline per process, see `server.py`) and at least one Arabic fixture (for example a Qatar
  customs or Mwani document).
- **Surya was not run.** Surya 2 (`surya-ocr` 0.22) runs OCR through a VLM served by vLLM or
  llama.cpp; that does not fit a CPU-only 4 GB container, and a generative reader is closer to the
  Haiku dual read than to a pixel-to-text engine. Its model licence would also need checking
  before commercial use.

## Results

<!-- bakeoff:data:start -->
<!-- bakeoff:data:end -->
