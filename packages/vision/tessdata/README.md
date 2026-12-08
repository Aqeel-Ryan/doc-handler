# Tesseract language files (local reading, decision 70, round 4.1)

The local reading step (`packages/vision/src/local-ocr.ts`) reads text and word boxes from images on our own server with Tesseract, through tesseract.js 6 (WebAssembly, in-process). It loads these two files from this folder and nothing else: `langPath` is this folder, `cacheMethod: 'none'`, `gzip: false`, no CDN. Nothing is fetched at run time; `packages/vision/test/local-ocr-network.unit.test.ts` runs the OCR with every network call blocked.

| file | source | sha256 | size |
|---|---|---|---|
| `eng.traineddata` | https://github.com/tesseract-ocr/tessdata_best (`eng.traineddata`) | `8280aed0782fe27257a68ea10fe7ef324ca0f8d85bd2fd145d1c2b560bcb66ba` | 15.4 MB |
| `ara.traineddata` | https://github.com/tesseract-ocr/tessdata_best (`ara.traineddata`) | `ab9d157d8e38ca00e7e39c7d5363a5239e053f5b0dbdb3167dde9d8124335896` | 12.6 MB |

Licence: Apache 2.0 (the tessdata repositories). Engine docs: https://github.com/naptha/tesseract.js and https://tesseract-ocr.github.io/tessdoc/.

Why "best" and not "fast" (https://github.com/tesseract-ocr/tessdata_fast, 4.1 MB and 1.4 MB): on the synthetic image cases "best" found names that "fast" missed (a consignee on the scanned purchase order, the Arabic sender name in a WhatsApp screenshot), at about twice the time (0.5 to 1.5 s a page on a laptop). Finding names is the point of this step, so recall wins. To switch: replace the two files with the `tessdata_fast` ones and update this table (the hash test in `local-ocr` reads this table).
