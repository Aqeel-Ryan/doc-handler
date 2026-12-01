---
type: reference
status: current
summary: "HTTP contract and ports of the Tesseract and PaddleOCR sidecar containers."
known-issues:
  - "Does not mention the ocr-paddle-mobile service (port 8704, profile ocr-bakeoff)"
aliases: ["OCR sidecars"]
tags: [marsa/ocr, marsa/tools]
---
# OCR sidecars

Self-hosted OCR engines behind one HTTP contract, so the `ImageOcr` adapter and the bake-off
(`tools/scripts/ocr-bakeoff.ts`) talk to all of them the same way. Nothing leaves the host (D-08).

Started by `pnpm dev` (via `pnpm dev:infra`). To start only these:

    docker compose --profile ocr up -d --build ocr-tesseract ocr-paddle

## Contract

`POST /ocr?lang=en,ar` with the raw image bytes as the body (PNG or JPEG).

```json
{
  "engine": "paddle-server",
  "engine_version": "3.7.0",
  "width": 1284, "height": 1798,
  "rotated": 0,
  "ms": 4210,
  "lines": [{ "text": "BILL OF LADING", "bbox": [855, 262, 1058, 290], "conf": 0.99 }]
}
```

- `bbox` is `[x0, y0, x1, y1]` in pixels of the image the engine actually read, origin top-left.
  If the engine corrected orientation, `rotated` says by how many degrees clockwise and
  `width`/`height` describe the corrected image. The adapter normalises to `[0,1]`.
- `lines` come back in the engine's reading order; the adapter re-sorts.

`GET /health` returns `{"ok": true}` once models are loaded.

| Service         | Port | Engine                                        |
| --------------- | ---- | --------------------------------------------- |
| `ocr-tesseract` | 8701 | Tesseract 5 (Debian bookworm) with OSD + ara  |
| `ocr-paddle`    | 8702 | PaddleOCR 3.7 (PP-OCRv5 server det + mobile rec), CPU |
