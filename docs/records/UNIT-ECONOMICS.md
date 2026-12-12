# MARSA Spot unit economics: what it costs to run

Written 2026-12-12 by `tools/scripts/unit-economics.ts`. **Rebuild this file and the CSV after more live use:** `pnpm exec tsx tools/scripts/unit-economics.ts report` (no model call; reads `fixtures/unit-economics/usage.jsonl` and `load.json`). New measurements: `SPOT_RECORD=1 pnpm exec tsx tools/scripts/unit-economics.ts measure` (live, capped by MAX_USD), `... load` (local), `... probe` (cache lifetime). Companion: `docs/records/UNIT-ECONOMICS.csv` (every input and formula, with its tag).

Checked against DECISIONS.md: this document measures cost only. It changes nothing in the product and scores no accuracy (W13, W14: cost is measured on made-up mail of realistic length). The levers in section 11 are listed, not built.

**Tags on every figure:** `[measured]` from the live calls in the usage log or from a local run on this machine; `[calculated]` by a formula from measured or published figures (the formula is in the CSV); `[assumed]` an assumption that is stated where it is made; `[published]` from Anthropic's or Meta's own page.

**Reading guide.** Costs are in USD. A call has three parts: input that is not cached, cached input (written once at 1.25 times the input price, read at 0.1 times), and output. For these tasks the cached part is the fixed instructions and schema; the mail itself is always uncached. "Warm" is a call whose instructions were read from the cache; "cold" is one that had to write them. Typical work in a busy office is warm.

## 1. How this was measured

- **Price table checked today (12 Dec 2026) against Anthropic's published prices:** https://platform.claude.com/docs/en/about-claude/pricing. Haiku 5.5: USD 0.10 in / 0.50 out per million tokens for prompts up to 100,000 tokens; cache write 0.125 (5 minutes) or 0.20 (1 hour); cache read 0.01. Sonnet 5.5: 2 in / 10 out; write 2.50 or 4; read 0.10. The repo's table (`packages/llm/src/prices.ts`) matches on input, output, the 1.25 write factor and the 0.1 read factor. It has no factor for the **1-hour** cache write (2 times input), which section 8 needs; this document uses the published figure. [published]
- **Mail:** 67 synthetic items written by the test-mail writer (briefs `docs/records/blind-brief/cost-a.md`, `cost-b.md`): customer-side mail, partner replies, a 16-mail thread, WhatsApp chats and Aqeel questions. Everything invented. The writer produced mail shorter than the brief asked for (median of a mail's text 1666 characters; the brief wanted 1,500 to 12,000), so **every text step is also run at "realistic" length** (the mail plus a signature, a 1,000-character disclaimer and two quoted earlier messages) **and "heavy" length** (a double disclaimer and five quoted messages). Added blocks are built by `pad()` in the script. [measured]
- **Attachments of real size:** the file sizes are the writer's (PDF 215 to 486 KB, spreadsheet 38 KB). The image and PDF steps use real files: rate-sheet PDFs from `fixtures/rate-sheets` (123 to 169 KB) and a scanned fax PNG (238 KB), through the real local reading step.
- **Path:** each prompt is built by the product's own builder and goes through the real gateway (name shield; local OCR and black-out for images), so the tokens are what the product sends. The synthetic mail holds none of the fixture dictionary's names, so the shield replaced nothing; real mail with names has placeholders of about the same length (the call map says the effect is neutral or slightly smaller). [assumed]
- **Cold and warm:** the first call of each task carries a run-only marker at the end of its instructions so no earlier cache can answer it (a few tokens more than the product); the call straight after it, with the same marker, reads the cache. Every later call of that task in the run is warm. The mean warm and cold figures below are from these calls.
- **Totals:** 144 live calls recorded in the usage log, USD 1.1844 by the API's own token counts priced by the repo's table (re-priced here from the tokens: USD 1.1637); 0 call(s) did not give a usable answer. A cut-off answer is billed and the product then reads the mail by rules, so it is counted. Call counts per run are in the usage log's `run` column.

### Measured per-step table

Mean over the calls of that step. In = uncached input tokens; cached = cache read tokens (warm) or written tokens (cold); USD re-priced from the tokens.

| scenario | step | state | calls | in | cached | out | USD a call |
|---|---|---|---|---|---|---|---|
| rfq:sea full container | enquiry (as written) | cold | 1 | 830 | 4212 | 408 | 0.0008 |
| rfq:sea full container | enquiry (as written) | warm | 1 | 830 | 4212 | 427 | 0.0003 |
| rfq:sea full container | enquiry (realistic) | warm | 1 | 3059 | 4212 | 438 | 0.0006 |
| rfq:sea full container | enquiry (heavy) | warm | 1 | 3060 | 4212 | 438 | 0.0006 |
| rfq:sea full container | enquiry (as written, mail 2) | warm | 1 | 1299 | 4212 | 367 | 0.0004 |
| rfq:sea full container | enquiry (as written, mail 3) | warm | 1 | 904 | 4212 | 1500 | 0.0009 |
| rfq:sea full container | enquiry (as written, mail 4) | warm | 1 | 383 | 4212 | 354 | 0.0003 |
| rfq:sea full container | mood-read (first customer mail) | cold | 1 | 1068 | 1649 | 212 | 0.0004 |
| rfq:sea full container | mood-read (first customer mail) | warm | 1 | 1068 | 1649 | 281 | 0.0003 |
| rfq:sea shared container | enquiry (as written) | warm | 1 | 558 | 4212 | 356 | 0.0003 |
| rfq:sea shared container | enquiry (realistic) | warm | 1 | 2233 | 4212 | 356 | 0.0004 |
| rfq:sea shared container | enquiry (heavy) | warm | 1 | 3435 | 4212 | 356 | 0.0006 |
| rfq:sea shared container | enquiry (as written, mail 2) | warm | 1 | 506 | 4212 | 369 | 0.0003 |
| rfq:sea shared container | enquiry (as written, mail 3) | warm | 1 | 797 | 4212 | 420 | 0.0003 |
| rfq:sea shared container | enquiry (as written, mail 4) | warm | 1 | 494 | 4212 | 443 | 0.0003 |
| rfq:sea shared container | mood-read (first customer mail) | warm | 1 | 793 | 1649 | 10 | 0.0001 |
| rfq:air | enquiry (as written) | warm | 1 | 617 | 4212 | 448 | 0.0003 |
| rfq:air | enquiry (realistic) | warm | 1 | 2400 | 4212 | 1482 | 0.0010 |
| rfq:air | enquiry (heavy) | warm | 1 | 3454 | 4212 | 441 | 0.0006 |
| rfq:air | enquiry (as written, mail 2) | warm | 1 | 441 | 4212 | 379 | 0.0003 |
| rfq:air | enquiry (as written, mail 3) | warm | 1 | 732 | 4212 | 555 | 0.0004 |
| rfq:air | enquiry (as written, mail 4) | warm | 1 | 470 | 4212 | 410 | 0.0003 |
| rfq:air | mood-read (first customer mail) | warm | 1 | 853 | 1649 | 59 | 0.0001 |
| rfq:reefer | enquiry (as written) | warm | 1 | 655 | 4212 | 465 | 0.0003 |
| rfq:reefer | enquiry (realistic) | warm | 1 | 2518 | 4212 | 460 | 0.0005 |
| rfq:reefer | enquiry (heavy) | warm | 1 | 3452 | 4212 | 466 | 0.0006 |
| rfq:reefer | enquiry (as written, mail 2) | warm | 1 | 788 | 4212 | 412 | 0.0003 |
| rfq:reefer | mood-read (first customer mail) | warm | 1 | 895 | 1649 | 50 | 0.0001 |
| rfq:dangerous goods | enquiry (as written) | warm | 1 | 606 | 4212 | 429 | 0.0003 |
| rfq:dangerous goods | enquiry (realistic) | warm | 1 | 2369 | 4212 | 442 | 0.0005 |
| rfq:dangerous goods | enquiry (heavy) | warm | 1 | 3418 | 4212 | 436 | 0.0006 |
| rfq:dangerous goods | enquiry (as written, mail 2) | warm | 1 | 806 | 4212 | 1086 | 0.0007 |
| rfq:dangerous goods | mood-read (first customer mail) | warm | 1 | 840 | 1649 | 10 | 0.0001 |
| rfq:incomplete request | enquiry (as written) | warm | 1 | 324 | 4212 | 352 | 0.0003 |
| rfq:incomplete request | enquiry (realistic) | warm | 1 | 1563 | 4212 | 359 | 0.0004 |
| rfq:incomplete request | enquiry (heavy) | warm | 1 | 3141 | 4212 | 363 | 0.0005 |
| rfq:incomplete request | enquiry (as written, mail 2) | warm | 1 | 362 | 4212 | 389 | 0.0003 |
| rfq:incomplete request | enquiry (as written, mail 3) | warm | 1 | 1063 | 4212 | 365 | 0.0003 |
| rfq:incomplete request | enquiry (as written, mail 4) | warm | 1 | 1042 | 4212 | 1500 | 0.0009 |
| rfq:incomplete request | mood-read (first customer mail) | warm | 1 | 596 | 1649 | 10 | 0.000081 |
| possible RFQ | mail-classify (mail 1) | cold | 1 | 1929 | 2268 | 447 | 0.0007 |
| possible RFQ | mail-classify (mail 1) | warm | 1 | 1929 | 2268 | 482 | 0.0005 |
| possible RFQ | mail-classify (mail 2) | warm | 1 | 3082 | 2268 | 158 | 0.0004 |
| possible RFQ | mail-classify (mail 3) | warm | 1 | 2789 | 2268 | 934 | 0.0008 |
| possible RFQ | enquiry when made an RFQ (mail 1) | warm | 1 | 1929 | 4212 | 328 | 0.0004 |
| possible RFQ | enquiry when made an RFQ (mail 2) | warm | 1 | 3082 | 4212 | 324 | 0.0005 |
| possible RFQ | enquiry when made an RFQ (mail 3) | warm | 1 | 2789 | 4212 | 351 | 0.0005 |
| inside request | plain-request (mail 1) | cold | 1 | 3024 | 2191 | 304 | 0.0007 |
| inside request | plain-request (mail 1) | warm | 1 | 3024 | 2191 | 882 | 0.0008 |
| inside request | plain-request (mail 2) | warm | 1 | 4006 | 2191 | 256 | 0.0006 |
| incomplete request, answer to our question | mood-read (ca35) | warm | 1 | 366 | 1649 | 9 | 0.000058 |
| incomplete request, answer to our question | mood-read (ca36) | warm | 1 | 443 | 1649 | 10 | 0.000066 |
| customer answer | mood-read (Customer accepts a quotation.) | warm | 1 | 353 | 1649 | 10 | 0.000057 |
| customer answer | customer-answer when the rules do not decide (ca37) | cold | 1 | 360 | 1357 | 510 | 0.0005 |
| customer answer | customer-answer when the rules do not decide (ca37) | warm | 1 | 360 | 1357 | 593 | 0.0003 |
| customer answer | mood-read (Terse acceptance of a quotatio) | warm | 1 | 315 | 1649 | 10 | 0.000053 |
| customer answer | customer-answer when the rules do not decide (ca38) | warm | 1 | 322 | 1357 | 459 | 0.0003 |
| customer answer | mood-read (Customer negotiates price and ) | warm | 1 | 453 | 1649 | 92 | 0.0001 |
| customer answer | customer-answer when the rules do not decide (ca39) | warm | 1 | 454 | 1357 | 95 | 0.0001 |
| customer answer | mood-read (Customer negotiates rate, paym) | warm | 1 | 482 | 1649 | 186 | 0.0002 |
| customer answer | customer-answer when the rules do not decide (ca40) | warm | 1 | 486 | 1357 | 95 | 0.0001 |
| customer answer | mood-read (Polite decline of a quotation ) | warm | 1 | 359 | 1649 | 10 | 0.000057 |
| customer answer | customer-answer when the rules do not decide (ca41) | warm | 1 | 362 | 1357 | 95 | 0.000097 |
| customer answer | mood-read (Terse decline of a quotation.) | warm | 1 | 255 | 1649 | 10 | 0.000047 |
| customer answer | customer-answer when the rules do not decide (ca42) | warm | 1 | 256 | 1357 | 95 | 0.000087 |
| partner reply: plain text | partner-quote (cb01, FCL) | cold | 1 | 966 | 4882 | 737 | 0.0215 |
| partner reply: plain text | partner-quote (cb01, FCL) | warm | 1 | 966 | 4882 | 700 | 0.0094 |
| partner reply: plain text | partner-quote (cb02, FCL) | warm | 1 | 1076 | 4882 | 1633 | 0.0190 |
| partner reply: plain text | partner-quote (cb03, LCL) | warm | 1 | 1027 | 4882 | 1272 | 0.0153 |
| partner reply: plain text | partner-quote (cb04, air) | warm | 1 | 1082 | 4882 | 1128 | 0.0139 |
| partner reply: plain text | partner-quote (cb05, air) | warm | 1 | 964 | 4882 | 1010 | 0.0125 |
| partner reply: plain text | partner-quote (cb06, road) | warm | 1 | 1278 | 4882 | 1227 | 0.0153 |
| partner reply: quotes only part of the route | partner-quote (cb07, FCL) | warm | 1 | 848 | 4882 | 1135 | 0.0135 |
| partner reply: quotes only part of the route | partner-quote (cb08, air) | warm | 1 | 893 | 4882 | 886 | 0.0111 |
| partner reply: revised price | partner-quote (cb12, FCL) | warm | 1 | 605 | 4882 | 619 | 0.0079 |
| partner reply: plain text | partner-quote (written) | warm | 1 | 966 | 4882 | 700 | 0.0094 |
| partner reply: plain text | partner-quote (heavy) | warm | 1 | 966 | 4882 | 706 | 0.0095 |
| partner reply: PDF rate sheet | partner-quote on the cover mail (cb09): no figure in the body | warm | 1 | 457 | 4882 | 470 | 0.0061 |
| partner reply: PDF rate sheet | partner-quote on the cover mail (cb10): no figure in the body | warm | 1 | 484 | 4882 | 294 | 0.0044 |
| partner reply: PDF rate sheet | partner-quote with the sheet's text as .csv (cb09) | warm | 1 | 1680 | 4882 | 1130 | 0.0151 |
| partner reply: PDF rate sheet | partner-quote with the sheet's text as .csv (cb10) | warm | 1 | 2680 | 4882 | 1128 | 0.0171 |
| partner reply: spreadsheet | partner-quote on the body only (cb11); the .xlsx is stored, not sent | warm | 1 | 573 | 4882 | 553 | 0.0072 |
| partner reply: spreadsheet | partner-quote with the rows as .csv (cb11) | warm | 1 | 2390 | 4882 | 642 | 0.0117 |
| long thread (16 mails) | mail 1: mood-read | warm | 1 | 609 | 1649 | 10 | 0.000082 |
| long thread (16 mails) | mail 2: partner-quote | warm | 1 | 595 | 4882 | 224 | 0.0039 |
| long thread (16 mails) | mail 3: partner-quote | warm | 1 | 547 | 4882 | 224 | 0.0038 |
| long thread (16 mails) | mail 4: partner-quote | warm | 1 | 570 | 4882 | 901 | 0.0106 |
| long thread (16 mails) | mail 6: mood-read | warm | 1 | 347 | 1649 | 10 | 0.000056 |
| long thread (16 mails) | mail 7: partner-quote | warm | 1 | 468 | 4882 | 254 | 0.0040 |
| long thread (16 mails) | mail 8: mood-read | warm | 1 | 219 | 1649 | 10 | 0.000043 |
| long thread (16 mails) | mail 9: partner-quote | warm | 1 | 384 | 4882 | 224 | 0.0035 |
| long thread (16 mails) | mail 10: partner-quote | warm | 1 | 336 | 4882 | 224 | 0.0034 |
| long thread (16 mails) | mail 12: partner-quote | warm | 1 | 503 | 4882 | 631 | 0.0078 |
| long thread (16 mails) | mail 13: partner-quote | warm | 1 | 673 | 4882 | 903 | 0.0109 |
| long thread (16 mails) | mail 14: mood-read | warm | 1 | 273 | 1649 | 158 | 0.0001 |
| long thread (16 mails) | mail 15: partner-quote | warm | 1 | 537 | 4882 | 706 | 0.0086 |
| long thread (16 mails) | mail 16: mood-read | warm | 1 | 386 | 1649 | 190 | 0.0002 |
| WhatsApp customer line: enquiry | enquiry on the chat (cb14) | warm | 1 | 390 | 4212 | 366 | 0.0003 |
| WhatsApp customer line: enquiry | enquiry on the chat (cb15) | warm | 1 | 408 | 4212 | 382 | 0.0003 |
| Aqeel | polish (a draft note, switched on) | cold | 2 | 69 | 602 | 52 | 0.0001 |
| Aqeel | polish (a draft note, switched on) | warm | 2 | 69 | 602 | 57 | 0.000041 |
| partner reply: text PDF rate sheet | vision-read: text-PDF rate sheet, 1 page(s) as text (rs01, 123 KB) | cold | 2 | 1245 | 5348 | 1756 | 0.0334 |
| partner reply: text PDF rate sheet | vision-read: text-PDF rate sheet, 1 page(s) as text (rs01, 123 KB) | warm | 2 | 1245 | 5348 | 1870 | 0.0217 |
| partner reply: multi-page rate sheet (text) | vision-read: multi-page text-PDF rate sheet, 2 pages as text (rs03, 169 KB) | warm | 3 | 2051 | 5347 | 3116 | 0.0358 |
| partner reply: multi-page rate sheet (images) | vision-read: PDF rate sheet with image pages, 2 pages, 2 as images (rs04, 132 KB) | warm | 3 | 7452 | 5347 | 3272 | 0.0482 |
| partner reply: scan | vision-read: a scanned fax of a rate table (scan-fax-table.png, 238 KB) | warm | 3 | 1364 | 5346 | 1388 | 0.0171 |
| Aqeel | plan (short question 1) | cold | 1 | 353 | 3918 | 33 | 0.0005 |
| Aqeel | plan (short question 1) | warm | 1 | 353 | 3918 | 33 | 0.000091 |
| Aqeel | answer (short question 1) | cold | 1 | 1091 | 773 | 136 | 0.0003 |
| Aqeel | answer (short question 1) | warm | 1 | 1091 | 773 | 136 | 0.0002 |
| Aqeel | plan (short question 2) | warm | 1 | 388 | 3918 | 62 | 0.0001 |
| Aqeel | answer (short question 2) | warm | 1 | 1094 | 773 | 462 | 0.0003 |
| Aqeel | plan (needs data question 3) | warm | 1 | 380 | 3918 | 114 | 0.0001 |
| Aqeel | answer (needs data question 3) | warm | 1 | 3638 | 773 | 272 | 0.0005 |
| Aqeel | plan (needs data question 4) | warm | 1 | 424 | 3918 | 287 | 0.0002 |
| Aqeel | answer (needs data question 4) | warm | 1 | 3650 | 773 | 118 | 0.0004 |
| Aqeel | plan (long chatty question 5) | warm | 1 | 533 | 3918 | 32 | 0.0001 |
| Aqeel | answer (long chatty question 5) | warm | 1 | 1694 | 773 | 460 | 0.0004 |
| Aqeel | plan (long chatty question 6) | warm | 1 | 548 | 3918 | 507 | 0.0003 |
| Aqeel | answer (long chatty question 6) | warm | 1 | 1677 | 773 | 858 | 0.0006 |
| cache lifetime probe | call 1 at +0 min | cold | 1 | 830 | 4210 | 1097 | 0.0012 |
| cache lifetime probe | call 2 at +4 min | warm | 1 | 830 | 4210 | 477 | 0.0004 |
| cache lifetime probe | call 3 at +9.5 min | cold | 1 | 830 | 4210 | 477 | 0.0008 |
| partner reply: text PDF rate sheet | vision-read-second: text-PDF rate sheet, 1 page(s) as text (rs01, 123 KB) | cold | 1 | 1245 | 5420 | 1580 | 0.0318 |
| partner reply: text PDF rate sheet | vision-read-second: text-PDF rate sheet, 1 page(s) as text (rs01, 123 KB) | warm | 1 | 1245 | 5420 | 1584 | 0.0189 |
| partner reply: multi-page rate sheet (text) | vision-read: multi-page text-PDF rate sheet, 2 pages as text (rs03, 169 KB) | cold | 1 | 2051 | 5350 | 3054 | 0.0480 |
| partner reply: multi-page rate sheet (text) | vision-read-second: multi-page text-PDF rate sheet, 2 pages as text (rs03, 169 KB) | cold | 1 | 2051 | 5419 | 2995 | 0.0476 |
| partner reply: multi-page rate sheet (text) | vision-read-second: multi-page text-PDF rate sheet, 2 pages as text (rs03, 169 KB) | warm | 1 | 2051 | 5419 | 2995 | 0.0346 |
| partner reply: multi-page rate sheet (images) | vision-read: PDF rate sheet with image pages, 2 pages, 2 as images (rs04, 132 KB) | cold | 1 | 7452 | 5350 | 3727 | 0.0655 |
| partner reply: multi-page rate sheet (images) | vision-read-second: PDF rate sheet with image pages, 2 pages, 2 as images (rs04, 132 KB) | cold | 1 | 7452 | 5419 | 3728 | 0.0657 |
| partner reply: multi-page rate sheet (images) | vision-read-second: PDF rate sheet with image pages, 2 pages, 2 as images (rs04, 132 KB) | warm | 1 | 7452 | 5419 | 3727 | 0.0527 |
| partner reply: scan | vision-read: a scanned fax of a rate table (scan-fax-table.png, 238 KB) | cold | 1 | 1364 | 5348 | 1358 | 0.0297 |
| partner reply: scan | vision-read-second: a scanned fax of a rate table (scan-fax-table.png, 238 KB) | cold | 1 | 1364 | 5417 | 1345 | 0.0297 |
| partner reply: scan | vision-read-second: a scanned fax of a rate table (scan-fax-table.png, 238 KB) | warm | 1 | 1364 | 5417 | 1344 | 0.0167 |

## 2. The unit costs every scenario is built from

Warm cost is the mean of the measured warm calls; cold cost = warm cost + cached tokens × (write price − read price). `[measured]` for tokens and warm cost, `[calculated]` for cold.

| unit | model | calls measured | in | cached | out | warm USD | cold USD | output share of warm cost |
|---|---|---|---|---|---|---|---|---|
| enquiry, mail as written | haiku | 20 | 684 | 4212 | 551 | 0.00039 | 0.00087 | 71% |
| enquiry, realistic length | haiku | 6 | 2357 | 4212 | 590 | 0.00057 | 0.00106 | 51% |
| enquiry, heavy mail | haiku | 6 | 3327 | 4212 | 417 | 0.00058 | 0.00107 | 36% |
| enquiry, sea full container | haiku | 4 | 854 | 4212 | 662 | 0.00046 | 0.00094 | 72% |
| enquiry, sea shared container | haiku | 4 | 589 | 4212 | 397 | 0.00030 | 0.00078 | 66% |
| enquiry, air | haiku | 4 | 565 | 4212 | 448 | 0.00032 | 0.00081 | 69% |
| enquiry, reefer | haiku | 2 | 722 | 4212 | 439 | 0.00033 | 0.00082 | 66% |
| enquiry, dangerous goods | haiku | 2 | 706 | 4212 | 758 | 0.00049 | 0.00098 | 77% |
| enquiry, incomplete request | haiku | 4 | 698 | 4212 | 652 | 0.00044 | 0.00092 | 74% |
| enquiry when a Possible RFQ is made an RFQ | haiku | 3 | 2600 | 4212 | 334 | 0.00047 | 0.00095 | 36% |
| mail-classify (rescue of a mail the rules could not settle) | haiku | 3 | 2600 | 2268 | 525 | 0.00055 | 0.00081 | 48% |
| plain-request (a colleague's request) | haiku | 2 | 3515 | 2191 | 569 | 0.00066 | 0.00091 | 43% |
| mood-read, the first customer mail of an RFQ | haiku | 6 | 841 | 1649 | 70 | 0.00014 | 0.00033 | 26% |
| mood-read, a customer's later mail | haiku | 8 | 378 | 1649 | 42 | 0.000075 | 0.00027 | 28% |
| customer-answer (only when the rules do not decide) | haiku | 6 | 373 | 1357 | 239 | 0.00017 | 0.00033 | 70% |
| partner-quote, plain-text reply | sonnet | 6 | 1066 | 4882 | 1162 | 0.01424 | 0.02595 | 82% |
| partner-quote, reply that quotes part of the route | sonnet | 2 | 871 | 4882 | 1011 | 0.01233 | 0.02405 | 82% |
| partner-quote, revised price | sonnet | 1 | 605 | 4882 | 619 | 0.00789 | 0.01960 | 78% |
| partner-quote, the same mail (cb01) as written | sonnet | 1 | 966 | 4882 | 700 | 0.00942 | 0.02114 | 74% |
| partner-quote, the same mail (cb01) at realistic length | sonnet | 1 | 966 | 4882 | 700 | 0.00942 | 0.02114 | 74% |
| partner-quote, heavy reply (long quoted history and disclaimers) | sonnet | 1 | 966 | 4882 | 706 | 0.00948 | 0.02120 | 74% |
| partner-quote on a cover mail with no figure (a PDF sheet is attached) | sonnet | 2 | 471 | 4882 | 382 | 0.00525 | 0.01697 | 73% |
| partner-quote with the sheet's text as .csv | sonnet | 2 | 2180 | 4882 | 1129 | 0.01614 | 0.02786 | 70% |
| partner-quote, spreadsheet reply (body only) | sonnet | 1 | 573 | 4882 | 553 | 0.00716 | 0.01888 | 77% |
| partner-quote, spreadsheet rows as .csv | sonnet | 1 | 2390 | 4882 | 642 | 0.01169 | 0.02341 | 55% |
| vision-read, text-PDF sheet, 1 page | sonnet | 2 | 1245 | 5348 | 1870 | 0.02172 | 0.03456 | 86% |
| vision-read, text-PDF sheet, 2 pages | sonnet | 3 | 2051 | 5347 | 3116 | 0.03580 | 0.04863 | 87% |
| vision-read, PDF with 2 image pages | sonnet | 3 | 7452 | 5347 | 3272 | 0.04816 | 0.06099 | 68% |
| vision-read, a scanned fax | sonnet | 3 | 1364 | 5346 | 1388 | 0.01714 | 0.02997 | 81% |
| vision-read-second, a second reading | sonnet | 4 | 3028 | 5419 | 2413 | 0.03072 | 0.04373 | 79% |
| aqeel-plan, short question | haiku | 2 | 371 | 3918 | 48 | 0.000100 | 0.00055 | 24% |
| aqeel-plan, question that needs data | haiku | 2 | 402 | 3918 | 201 | 0.00018 | 0.00063 | 56% |
| aqeel-plan, long chatty question | haiku | 2 | 541 | 3918 | 270 | 0.00023 | 0.00068 | 59% |
| aqeel-answer, short | haiku | 2 | 1093 | 773 | 299 | 0.00027 | 0.00036 | 56% |
| aqeel-answer, data looked up | haiku | 2 | 3644 | 773 | 195 | 0.00047 | 0.00056 | 21% |
| aqeel-answer, long chatty | haiku | 2 | 1686 | 773 | 659 | 0.00051 | 0.00059 | 65% |
| aqeel-polish (switched on) | haiku | 2 | 69 | 602 | 57 | 0.000041 | 0.00011 | 69% |
| enquiry on a WhatsApp chat | haiku | 2 | 399 | 4212 | 374 | 0.00027 | 0.00075 | 70% |

**What the table says.** The two Sonnet tasks are almost the whole bill: a partner-quote read costs about USD 0.0142 warm against about USD 0.00057 for an enquiry read, and a vision read about USD 0.0171. In a partner-quote call **82% of the cost is the answer the model writes** (about 1162 tokens at USD 10 per million); the mail it reads is cheap. For the Haiku tasks the cache saves more than half of the input cost but the whole call is under a tenth of a cent, so caching decides little there.

## 3. Scenarios: what happens, what it cost, why

### A1 Ordinary mail and newsletters (never reach a model)
- **Steps:** the sorter reads the sender, subject, list headers and, if needed, the body on our server (rules only) and settles "ordinary": nothing is stored and nothing is read further.
- **Cost:** warm USD 0, cold USD 0 [measured: no call]. no model call.
- **Why:** the rules read it on our own server; nothing is sent to a model. The sorter took a median of 0 ms and at most 4.2 ms on the 36 sorted test mails [measured, this machine]. In this test set ordinary -> rfq: 1, ordinary -> ordinary: 7, newsletter -> ordinary: 5; one mail the writer meant as ordinary was settled as a request by the rules, which is the only way an "ordinary" mail reaches a model [measured].

### A2 A mailbox's full day of sorting (150 mails)
- **Steps:** 150 mails a day are sorted by rules. About 10 a day per coordinator become RFQs (the load profile); the rest are ordinary or Possible RFQs, which are stored as codes only.
- **Cost:** warm USD 0, cold USD 0 [measured: no call]. no model call.
- **Why:** the rules read it on our own server; nothing is sent to a model. Sorting 150 mails is about 0.07 s of one core even at 0.5 ms a mail [calculated]; the model cost of sorting is zero by construction (the rules never call a model). The model is paid for only by the 10 mails that become RFQs, and by what follows them.

### B1 A Possible RFQ that a person dismisses ("Not for us")
- **Steps:** stored as codes only; a person presses "Not for us". No reading at all.
- **Cost:** warm USD 0, cold USD 0 [measured: no call]. no model call.
- **Why:** the rules read it on our own server; nothing is sent to a model.

### B2 A Possible RFQ that becomes an RFQ ("Make an RFQ from it")
- **Steps:** the click reads it for the first time: enquiry (Haiku), then mood-read (Haiku) once the RFQ is made.
- **Cost:** warm USD 0.0006, cold USD 0.0013 [measured units, calculated sum]. enquiry (USD 0.0005) + mood-read (USD 0.0001).
- **Why:** the enquiry step is 78% of it; it runs on Haiku, so the call is a fraction of a cent. The classifier (mail-classify, USD 0.0005 warm) runs only on mail the rules could not decide and never marks mail as noise; add it if it ran.

### C1 A plain RFQ, sea full container
- **Steps:** the sorter settles it as an RFQ; enquiry (Haiku) reads it (also when the rules read the lane completely: round 4.0 reads the cargo facts and the reefer and dangerous-goods flags a second time); mood-read (Haiku) reads the customer's mood. Reefer and dangerous goods are the same single enquiry call.
- **Cost:** warm USD 0.0006, cold USD 0.0013 [measured units, calculated sum]. enquiry (sea full container) (USD 0.0005) + mood-read (USD 0.0001).
- **Why:** the enquiry (sea full container) step is 77% of it; it runs on Haiku, so the call is a fraction of a cent.

### C2 A plain RFQ, sea shared container
- **Steps:** the sorter settles it as an RFQ; enquiry (Haiku) reads it (also when the rules read the lane completely: round 4.0 reads the cargo facts and the reefer and dangerous-goods flags a second time); mood-read (Haiku) reads the customer's mood. Reefer and dangerous goods are the same single enquiry call.
- **Cost:** warm USD 0.0004, cold USD 0.0011 [measured units, calculated sum]. enquiry (sea shared container) (USD 0.0003) + mood-read (USD 0.0001).
- **Why:** the enquiry (sea shared container) step is 69% of it; it runs on Haiku, so the call is a fraction of a cent.

### C3 A plain RFQ, air
- **Steps:** the sorter settles it as an RFQ; enquiry (Haiku) reads it (also when the rules read the lane completely: round 4.0 reads the cargo facts and the reefer and dangerous-goods flags a second time); mood-read (Haiku) reads the customer's mood. Reefer and dangerous goods are the same single enquiry call.
- **Cost:** warm USD 0.0005, cold USD 0.0011 [measured units, calculated sum]. enquiry (air) (USD 0.0003) + mood-read (USD 0.0001).
- **Why:** the enquiry (air) step is 70% of it; it runs on Haiku, so the call is a fraction of a cent.

### C4 A plain RFQ, reefer
- **Steps:** the sorter settles it as an RFQ; enquiry (Haiku) reads it (also when the rules read the lane completely: round 4.0 reads the cargo facts and the reefer and dangerous-goods flags a second time); mood-read (Haiku) reads the customer's mood. Reefer and dangerous goods are the same single enquiry call.
- **Cost:** warm USD 0.0005, cold USD 0.0011 [measured units, calculated sum]. enquiry (reefer) (USD 0.0003) + mood-read (USD 0.0001).
- **Why:** the enquiry (reefer) step is 71% of it; it runs on Haiku, so the call is a fraction of a cent.

### C5 A plain RFQ, dangerous goods
- **Steps:** the sorter settles it as an RFQ; enquiry (Haiku) reads it (also when the rules read the lane completely: round 4.0 reads the cargo facts and the reefer and dangerous-goods flags a second time); mood-read (Haiku) reads the customer's mood. Reefer and dangerous goods are the same single enquiry call.
- **Cost:** warm USD 0.0006, cold USD 0.0013 [measured units, calculated sum]. enquiry (dangerous goods) (USD 0.0005) + mood-read (USD 0.0001).
- **Why:** the enquiry (dangerous goods) step is 78% of it; it runs on Haiku, so the call is a fraction of a cent.

### D1 An incomplete request, one round of questions to the customer
- **Steps:** enquiry (Haiku) and mood-read on the first mail; the coordinator's question is built by code (no model); the customer's answer is linked, mood-read reads it, and the rules read the values.
- **Cost:** warm USD 0.0006, cold USD 0.0015 [measured units, calculated sum]. enquiry (USD 0.0004) + mood-read (USD 0.0001) + mood-read on the answer (USD 0.000075).
- **Why:** the enquiry step is 67% of it; it runs on Haiku, so the call is a fraction of a cent.

### D2 An incomplete request, two rounds of questions
- **Steps:** as D1, and a second answer is read by mood-read.
- **Cost:** warm USD 0.0007, cold USD 0.0018 [measured units, calculated sum]. enquiry (USD 0.0004) + mood-read (USD 0.0001) + 2 × mood-read on an answer (USD 0.000075).
- **Why:** the enquiry step is 60% of it; it runs on Haiku, so the call is a fraction of a cent.

### E. Partner replies, per reply

### E1 plain text
- **Steps:** partner-quote (Sonnet) reads the partner's new words (quoted history is cut) with the lane asked for.
- **Cost:** warm USD 0.0142, cold USD 0.0260 [measured units, calculated sum]. partner-quote (USD 0.0142).
- **Why:** the partner-quote step is 100% of it; it runs on Sonnet and its output is 82% of the call.

### E2 a text PDF rate sheet with rebuilt tables
- **Steps:** partner-quote reads the cover mail first; with no usable figure in the body the PDF goes through the vision step: a text page goes as text (plain text plus the rebuilt-table addendum), no image tokens; a second reading follows only if the first is a single unproven quote.
- **Cost:** warm USD 0.0423, cold USD 0.0734 [measured units, calculated sum]. partner-quote on the cover mail (USD 0.0052) + vision-read (1 text page) (USD 0.0217) + 0.5 × second reading (USD 0.0307).
- **Why:** the vision-read (1 text page) step is 51% of it; it runs on Sonnet and its output is 86% of the call. If the body already holds the price, only the first call is made (E1).

### E3 a scan
- **Steps:** cover mail read; the scan goes through local OCR and black-out on our server (no model), then one vision-read (images) and a second reading.
- **Cost:** warm USD 0.0531, cold USD 0.0907 [measured units, calculated sum]. partner-quote on the cover mail (USD 0.0052) + vision-read (a scan) (USD 0.0171) + second reading (USD 0.0307).
- **Why:** the second reading step is 58% of it; it runs on Sonnet and its output is 79% of the call.

### E4 a spreadsheet
- **Steps:** the .xlsx is stored but not sent to the model (only .txt, .csv and .eml attachments are read as text); the body is read by partner-quote.
- **Cost:** warm USD 0.0072, cold USD 0.0189 [measured units, calculated sum]. partner-quote on the body (USD 0.0072).
- **Why:** the partner-quote on the body step is 100% of it; it runs on Sonnet and its output is 77% of the call. If the rows arrive as .csv: USD 0.0117.

### E5 a multi-page rate sheet (10 pages, as text)
- **Steps:** cover mail read; the sheet goes as one vision-read with every text page in one request. Cost per extra page is measured between the 1-page and 2-page sheets; 10 pages is extrapolated.
- **Cost:** warm USD 0.1690, cold USD 0.2000 [measured units, calculated sum]. partner-quote on the cover mail (USD 0.0052) + vision-read (first page) (USD 0.0217) + 9 × each further page (USD 0.0141) + 0.5 × second reading (USD 0.0307).
- **Why:** the each further page step is 75% of it; it runs on Sonnet and its output is 87% of the call. [calculated: the extra-page cost is a difference of two measured sheets, so it is rough.] If every page needs an image (rotated headers, a table without its header), each page is about 2,300 input tokens instead of about 260 to 470 as text.

### E6 a reply that quotes only part of the route
- **Steps:** partner-quote reads it; the code (not a model) records where the rate stops, so no extra call.
- **Cost:** warm USD 0.0123, cold USD 0.0241 [measured units, calculated sum]. partner-quote (USD 0.0123).
- **Why:** the partner-quote step is 100% of it; it runs on Sonnet and its output is 82% of the call.

**The reply mix is assumed:** plain text 55%, part of route 10%, text PDF 12%, spreadsheet 5%, scan 10%, multi-page sheet 8%. With it the expected cost of one reply is **USD 0.0333** [calculated: Σ share × cost]. Replace the shares with the real ones after live use (section 7 shows how much it matters).

### F. One RFQ with N partners asked

There is one partner-quote call per partner reply (not per page, not per partner asked). Request drafts, chasers and the comparison are code only. With 70% of partners answering [assumed]:

| partners asked | replies | model cost of the replies (warm) | cold |
|---|---|---|---|
| 1 | 0.7 | USD 0.0233 | USD 0.0360 |
| 3 | 2.1 | USD 0.0700 | USD 0.1081 |
| 6 | 4.2 | USD 0.1400 | USD 0.2163 |
| 10 | 7.0 | USD 0.2333 | USD 0.3605 |

**Why:** the cost grows in a straight line with the replies, and each reply costs at least a Sonnet call (USD 0.0142). Ten partners asked cost about 329 times what reading the enquiry costs.

### G. A long thread (16 mails) with a partner revising a price

- **Steps:** the model never receives a thread: each new mail is read alone with its quoted history cut (`stripQuoted`, `partnerWords`). Customer mails are read by mood-read; partner mails by partner-quote; a revised price is just one more partner-quote of the revised mail; the older quote is superseded by code.
- **Cost:** the 14 mails of the thread that reach a model cost **USD 0.0570** in all (14 warm calls) [measured]; per model-read mail USD 0.0041. The revision itself is one partner-quote: USD 0.0079.
- **Why:** the cost is the sum of the single mails, not a growing thread. Mail 15 costs the same as mail 3; only the size of its own new words matters. [measured]

### H1 A quotation revised after sending
- **Steps:** the coordinator revises and sends; quoting and sending are code only (no model).
- **Cost:** warm USD 0, cold USD 0 [measured: no call]. no model call.
- **Why:** the rules read it on our own server; nothing is sent to a model.

### H2 A customer answers a quotation: accepts, negotiates or declines
- **Steps:** mood-read reads the mail; the rules read the intent, and the model (customer-answer) is asked only when the rules do not decide. The rules decided 6 of 6 test answers (2 accepts, 2 negotiations, 2 declines) without the model [measured, a spy counted the asks]. 15% of real answers are assumed to need it.
- **Cost:** warm USD 0.0001, cold USD 0.0003 [measured units, calculated sum]. mood-read (USD 0.000075) + 0.15 × customer-answer (assumed share) (USD 0.0002).
- **Why:** the mood-read step is 75% of it; it runs on Haiku, so the call is a fraction of a cent.

### I1 An approval by a Manager
- **Steps:** the approval is a screen action with checks in code. No model reads anything (`readJson` has no caller in approvals, quoting or outcome).
- **Cost:** warm USD 0, cold USD 0 [measured: no call]. no model call.
- **Why:** the rules read it on our own server; nothing is sent to a model.

### J. Aqeel

- **Steps:** a starter button or a bare reference (RFQ-2026-0042) needs no model and does not count against the daily cap. A free question: aqeel-plan (Haiku) chooses at most 3 tools, code runs them, then aqeel-answer (Haiku) words the result. aqeel-polish runs only when switched on. An "ask-once" switch is a question the planner turns into a prepared action: the same plan + answer calls.
- **Cost [measured units, calculated sums]:** starter USD 0; short question USD 0.0004 (plan 0.000100 + answer 0.0003); a question that needs data USD 0.0006; a long chatty question USD 0.0007; polish USD 0.000041 on top when switched on. Cold, a short question costs USD 0.0009.
- **Why:** the planner reads about 3918 cached tokens of instructions and writes a few tokens; the answer step is bigger when tool results are long (a lookup sends up to 6,000 characters a result). Mix assumed: starter 35%, short 30%, look 25%, long 10%; expected USD 0.0003 per question [assumed mix, calculated]. The product caps a person at 60 questions and USD 0.25 a day (`aqeel_daily_questions`, `aqeel_daily_usd`), so Aqeel cannot cost more than about USD 5.50 per person-month whatever the use [calculated from the code's default, 22 days].

### K. WhatsApp, both lines

- **Customer line, an enquiry that becomes an RFQ:** chat sorting is rules only; the chat is read by one enquiry call (Haiku) on the chat text: USD 0.0003 warm [measured]. The customer's own messages are free; our replies are service messages at the customer's country rate: about 5 per RFQ [assumed] at USD 0.0157 (UAE) = USD 0.0785, after the first 1,000 a month per number are free; range USD 0.0455 (Bahrain) to 0.2200 (Kuwait) [calculated from the published card].
- **A status question:** read by rules (the rules call it a question): no model call, USD 0. Our answer is one service message (USD 0.0157).
- **Staff line:** a typed question goes to Aqeel (section J costs apply); alerts are utility templates at the utility rate, 3 per RFQ assumed = USD 0.0471 (UAE rate; USD 0.0273 to 0.1320 across the GCC).
- **Why:** the model is the small part (a tenth of a cent); the carrier's per-message price is larger than the model's, so WhatsApp cost is driven by how many messages go out, not by reading.

### K1 WhatsApp customer line: an enquiry becomes an RFQ (model part only)
- **Steps:** rules sort the chat; enquiry (Haiku) reads the chat text; the mood reader is not wired to WhatsApp.
- **Cost:** warm USD 0.0003, cold USD 0.0008 [measured units, calculated sum]. enquiry on the chat (USD 0.0003).
- **Why:** the enquiry on the chat step is 100% of it; it runs on Haiku, so the call is a fraction of a cent.

### K2 WhatsApp status question (model part only)
- **Steps:** read by rules; a reply is a free-text service message.
- **Cost:** warm USD 0, cold USD 0 [measured: no call]. no model call.
- **Why:** the rules read it on our own server; nothing is sent to a model.

### L. The learning loop, onboarding, storage

- **A correction** (a person fixes a reading; `recordReview`) writes rows in the database. No model call. The suggested stage (`suggestionFor`) is built by code, "never in a model prompt"; the daily `learning-idle` job only demotes idle entries. Model cost per correction and per week of suggestions: **USD 0** [measured by the call map: no `readJson` caller; not a live test].
- **Onboarding interviews** (Admin and Owner): a fixed script, "No model is called" (`packages/kernel/src/onboarding.ts`). USD 0.
- **Storage per RFQ [calculated]:** database rows about 21 KB per RFQ (from 156 RFQs in a test database; indexes and overhead at 1.6 times, assumed); with attachments about 1.04 MB of files per RFQ [assumed mix of files]. Per 1,000 RFQs kept a month: database 20 MB = USD 0.0023; files 1.02 GB = USD 0.0235 [assumed prices]. Storage is a rounding error beside the model cost; it matters only for retention over years.

## 4. The cost of one RFQ: light, typical, heavy

| RFQ | what it is | warm | cold | main driver |
|---|---|---|---|---|
| Light RFQ | a short sea FCL enquiry as written; 2 partners asked, both answer in plain text; one customer answer decided by the rules; no scan, no thread. | USD 0.0291 | USD 0.0534 | partner-quote (plain) 98% |
| Typical RFQ | a realistic-length enquiry; 4 partners asked, 3 answer with the assumed reply mix; one revised price; two customer mails after the quotation (one negotiation); 15% of answers need the model. | USD 0.1088 | USD 0.1761 | partner replies (assumed mix) 92% |
| Heavy RFQ | a long enquiry (heavy mail) that also needs a second reading of an attachment; 8 partners asked, 6 answer, a third of them with a PDF or scan; a 16-mail thread of customer questions; 3 Aqeel questions about it. | USD 0.2431 | USD 0.3952 | partner replies (scan share 20%) 92% |

Build-up by item:

- **Light RFQ** = enquiry (USD 0.0004) + mood-read (USD 0.0001) + 2 × partner-quote (plain) (USD 0.0142) + mood-read on the answer (USD 0.000075) = **USD 0.0291** [calculated].
- **Typical RFQ** = enquiry (USD 0.0006) + mood-read (USD 0.0001) + 3 × partner replies (assumed mix) (USD 0.0333) + revised partner price (USD 0.0079) + 2 × mood-read on customer mails (USD 0.000075) + 0.3 × customer-answer (assumed share) (USD 0.0002) = **USD 0.1088** [calculated].
- **Heavy RFQ** = 2 × enquiry (twice: with attachment text) (USD 0.0006) + mood-read (USD 0.0001) + 6 × partner replies (scan share 20%) (USD 0.0372) + 2 × revised partner prices (USD 0.0079) + 6 × mood-read on customer mails (USD 0.000075) + 1.8 × customer-answer (30% need it) (USD 0.0002) + 3 × Aqeel question (data lookup) (USD 0.0006) = **USD 0.2431** [calculated].

The model cost of an RFQ is therefore **0.029 to 0.243 dollars**, dominated by the partner replies (Sonnet). Everything the coordinator does on screen (approvals, quotation, sending, learning, onboarding) costs no model money.

## 5. Usage profiles: coordinators and seats

| profile | RFQs a day | partners asked | scan share | Aqeel questions a day | WhatsApp share | model cost per RFQ | model cost a month | Aqeel a month | WhatsApp carrier a month |
|---|---|---|---|---|---|---|---|---|---|
| Light coordinator | 4 | 2 | 5% | 3 | 0% | USD 0.0488 | USD 4.29 | USD 0.02 | USD 0.00 |
| Typical coordinator | 10 | 4 | 10% | 10 | 10% | USD 0.0982 | USD 21.60 | USD 0.08 | USD 2.76 |
| Heavy coordinator | 20 | 8 | 20% | 25 | 30% | USD 0.2133 | USD 93.84 | USD 0.19 | USD 16.58 |

- **Light coordinator:** a small trader or a quiet lane: a few RFQs a day, two partners each, almost no scans, an occasional question to Aqeel, no WhatsApp.
- **Typical coordinator:** the load profile the owner gave: 10 RFQs a day, four partners asked, one reply in ten a scan, ten Aqeel questions, one RFQ in ten by WhatsApp.
- **Heavy coordinator:** a spot-market desk: 20 RFQs, eight partners each, a fifth of replies are scans, heavy Aqeel use, a third of RFQs by WhatsApp.

**Seats that do not work RFQs** (a Manager, an Owner who is not also a coordinator, an Admin) cost only their Aqeel use, because approvals, screens and onboarding call no model:

| seat | Aqeel questions a day (assumed) | model cost a month | why |
|---|---|---|---|
| Manager | 8 | USD 0.06 | reviews and approves; asks Aqeel for what is late and what waits on partners; no RFQs worked, so no enquiry or partner reads |
| Owner | 5 | USD 0.04 | looks at the numbers and the team; a few Aqeel questions; approvals are code only |
| Admin | 2 | USD 0.02 | sets up users, mailboxes and the dictionary; the onboarding interview is a fixed script; an occasional Aqeel question |

## 6. Average cost per user per month, and per company

**Coordinator mix [assumed]:** 20% light, 60% typical, 20% heavy. A coordinator then costs **USD 32.68 a month** in model money (USD 37.66 with the WhatsApp carrier's per-message price at the UAE rate) [calculated]: light USD 4.32, typical USD 21.68, heavy USD 94.03.

**Company size [assumed seats]:** an Owner always; a Manager and an Admin once there are 5 coordinators or more (2 Managers at 20); the Owner of a small office is not also counted as a coordinator.

| coordinators | seats | model cost a month | with the WhatsApp carrier | per seat (model) | per coordinator (model) |
|---|---|---|---|---|---|
| 2 | 3 | USD 65.39 | USD 75.36 | USD 21.80 | USD 32.70 |
| 5 | 8 | USD 163.49 | USD 188.42 | USD 20.44 | USD 32.70 |
| 20 | 24 | USD 653.70 | USD 753.38 | USD 27.24 | USD 32.68 |

**Estimated average cost per user per month: USD 25.22 in model money** (about USD 29.06 with the WhatsApp carrier), over the seats of the three company sizes, at 22 working days. **Reasoning:** a typical coordinator's month is 220 RFQs at about USD 0.098 each, and almost all of that is the Sonnet reads of partner replies; the other seats cost cents. The figure moves with partners asked per RFQ and scan share more than with anything else (section 7). [calculated from assumed usage]

## 7. How the result moves

For a **typical coordinator** (10 RFQs a day), the model cost a month is:

| scan share of replies | 0% | 5% | 10% | 20% | 40% |
|---|---|---|---|---|---|
| USD a month | 19.19 | 20.39 | 21.59 | 23.98 | 28.77 |

| partners asked per RFQ | 1 | 2 | 4 | 6 | 8 | 10 |
|---|---|---|---|---|---|---|
| USD a month | 6.19 | 11.32 | 21.59 | 31.86 | 42.12 | 52.39 |

| mail length (the enquiry mail) | as written | realistic | heavy |
|---|---|---|---|
| USD a month | 21.55 | 21.59 | 21.59 |
| enquiry call, warm | USD 0.00039 (684 uncached tokens) | USD 0.00057 (2357 uncached tokens) | USD 0.00058 (3327 uncached tokens) |

Mail length hardly moves the bill: even a heavy mail adds a few thousandths of a cent to an enquiry, and the partner-quote call reads only the partner's new words (quoted history is cut): the same partner mail (cb01) costs USD 0.0094 as written, USD 0.0094 at realistic length and USD 0.0095 at heavy length, warm: flat, because the quoted history is cut before the model sees it. The spread between different partner mails (USD 0.0094 to USD 0.0190) is the length of the ANSWER the model writes, not of the mail. [measured]

| cache hit rate on the fixed prefix | 0% (every call writes) | 50% | 80% | 95% | 100% |
|---|---|---|---|---|---|
| USD a month | 34.30 | 27.94 | 24.13 | 22.22 | 21.59 |

With the cache missing on every call, a typical coordinator costs USD 34.30 a month against USD 21.59 fully warm: **a cold Sonnet call costs about 1.8 times a warm one** (writing the 4882-token instructions costs USD 0.0122 against USD 0.0005 to read them), so the hit rate matters for the Sonnet tasks even though the answer the model writes is the larger part of a warm call. It matters little for the Haiku tasks (cents). Section 8 works out the hit rate a company really gets. [calculated from measured warm and cold calls]

## 8. The cache with realistic gaps, and whether the 1-hour cache pays

**Lifetime check [measured]:** one enquiry task called three times with the same instructions: call 1 at +0 min: cache WRITE 4210 tokens; call 2 at +4 min: cache READ 4210 tokens; call 3 at +9.5 min: cache WRITE 4210 tokens. This confirms the 5-minute lifetime and that a read refreshes it.

**How the product uses the cache.** Only the system block (instructions) carries a cache mark; its prefix is the same text for every company and every person, because names are shielded and the instructions are ours. A cached prefix is therefore **shared by every call of that task on the same API key, whichever company made it** (Anthropic caches per workspace) [assumed: confirm with Anthropic that the workspace, not the company, is the unit; we run one key]. The hit rate of a task is then a function of the platform's call rate, not of one company's.

**Model (calculated).** Calls of a task arrive as a Poisson stream at λ per minute during a 9-hour day. A call hits if the previous call of the same task was within the lifetime (each hit refreshes it): hit = 1 − e^(−λ·TTL), and the day's first call always writes. With the 5-minute cache a miss writes at 1.25× input; with the 1-hour cache a miss writes at 2× input and the lifetime is 60 minutes.

| company | task | calls a day (company) | hit rate, alone, 5 min | hit rate, alone, 1 hour | USD a call, 5 min | USD a call, 1 hour | 1-hour pays? |
|---|---|---|---|---|---|---|---|
| 2 coordinators | enquiry | 20 | 16% | 85% | 0.00098 | 0.00069 | yes, saves USD 0.13 a month |
| 2 coordinators | mood-read | 60 | 42% | 98% | 0.00025 | 0.00014 | yes, saves USD 0.14 a month |
| 2 coordinators | partner-quote | 65 | 44% | 98% | 0.02075 | 0.01454 | yes, saves USD 8.84 a month |
| 2 coordinators | vision-read (images and PDF) | 14 | 11% | 73% | 0.02852 | 0.02272 | yes, saves USD 1.79 a month |
| 2 coordinators | customer-answer | 6 | 5% | 41% | 0.00032 | 0.00032 | no |
| 5 coordinators | enquiry | 50 | 36% | 98% | 0.00088 | 0.00059 | yes, saves USD 0.32 a month |
| 5 coordinators | mood-read | 150 | 75% | 99% | 0.00018 | 0.00014 | yes, saves USD 0.15 a month |
| 5 coordinators | partner-quote | 162 | 77% | 99% | 0.01691 | 0.01435 | yes, saves USD 9.10 a month |
| 5 coordinators | vision-read (images and PDF) | 35 | 27% | 95% | 0.02652 | 0.01815 | yes, saves USD 6.44 a month |
| 5 coordinators | customer-answer | 15 | 12% | 76% | 0.00031 | 0.00023 | yes, saves USD 0.02 a month |
| 20 coordinators | enquiry | 200 | 84% | 99% | 0.00065 | 0.00058 | yes, saves USD 0.33 a month |
| 20 coordinators | mood-read | 600 | 99% | 100% | 0.00014 | 0.00014 | yes, saves USD 0.01 a month |
| 20 coordinators | partner-quote | 648 | 100% | 100% | 0.01428 | 0.01427 | yes, saves USD 0.25 a month |
| 20 coordinators | vision-read (images and PDF) | 140 | 72% | 99% | 0.02072 | 0.01729 | yes, saves USD 10.56 a month |
| 20 coordinators | customer-answer | 60 | 42% | 98% | 0.00026 | 0.00017 | yes, saves USD 0.11 a month |

And across the platform, where companies share the prefix (hit rate of the 5-minute cache; "companies" of 5 coordinators each):

| companies on the key | enquiry | mood-read | partner-quote | vision-read | customer-answer |
|---|---|---|---|---|---|
| 1 | 36% | 75% | 77% | 27% | 12% |
| 10 | 99% | 100% | 100% | 96% | 75% |
| 50 | 100% | 100% | 100% | 100% | 100% |

**What the cache is worth to a company (alone on the key), per month [calculated]:**

| coordinators | no cache | 5-minute cache | 1-hour cache | best |
|---|---|---|---|---|
| 2 | USD 47.17 | USD 39.16 | USD 28.27 | 1-hour, saves USD 10.90 |
| 5 | USD 117.92 | USD 82.35 | USD 66.32 | 1-hour, saves USD 16.04 |
| 20 | USD 471.67 | USD 272.44 | USD 261.19 | 1-hour, saves USD 11.25 |

**Conclusion.** Alone on the key, a company of 2 coordinators pays USD 39.16 a month (call part of typical RFQs) with the 5-minute cache against USD 28.27 with the 1-hour cache and USD 47.17 with none; a company of 5 pays 82.35 against 66.32; a company of 20 pays 272.44 against 261.19. The **1-hour cache pays for a small company** (14 of 15 company-and-task rows are cheaper with it): a call every 10 to 30 minutes misses the 5-minute cache and hits the 1-hour one, and the Sonnet prefix is large (4882 tokens), so each miss costs USD 0.0117 extra. At 20 coordinators the gap closes (the 5-minute cache hits 100% of partner-quote calls), and with **10 companies on one key the 5-minute cache hits over 95% of every task, so the 1-hour cache buys almost nothing**. The 1-hour cache is not wired in the product today (the cache mark carries no lifetime), so this measures a lever, not the current bill. **Batch stays off in production** as ordered (it would halve the price but delay answers a person waits for).

## 9. Load: 1, 10 and 50 companies

Replayed, no model calls. **Measured on this machine** (Apple M5 Pro, 18 cores, 48 GB, darwin 27.2.0, Node v22.23.4) per unit of work; the production host will differ, so the units are what to carry over. Load for the three sizes is **calculated** from the units with the profile the owner gave (5 coordinators a company, 10 RFQs a coordinator a day, 150 mails a mailbox a day).

| unit of work | measured | note |
|---|---|---|
| local reading of one page image (OCR + black-out finders) | median 8.93 s a page wall time; 21.12 s of processor a page (9.65 s wall in a steady loop) | the first call also loads the models: 7.29 s; this runs on our server before any image is sent |
| memory while reading images | peak 2462 MB, 2462 MB after (base 160 MB) | the OCR models stay loaded in the worker |
| text extraction from a text-PDF page | 7 ms | prepare step 13.1 ms a page |
| the sorter, per mail | median 0 ms, max 4.2 ms | 36 mails |
| database rows per RFQ | about 21 KB | calculated from 156 RFQs, indexes assumed 1.6 times |
| model usage rows | one row per call (about 200 bytes) | plus the audit rows of the RFQ |

| | 1 company | 10 companies | 50 companies |
|---|---|---|---|
| coordinators | 5 | 50 | 250 |
| RFQs a day | 50 | 500 | 2500 |
| mails a day (150 a mailbox, 1 shared + 5 personal per company) | 900 | 9000 | 45000 |
| sorter processor time a day | 0.45 s | 4.50 s | 22.50 s |
| image pages read locally a day (scans and image pages) | 42 | 420 | 2100 |
| local reading processor time a day | 14.78 min | 147.84 min | 739.20 min |
| cores busy at the busiest hour (3× the 9-hour average) | 0.08 | 0.82 | 4.11 |
| worker throughput needed (RFQs a minute at the busiest hour) | 0.28 | 2.78 | 13.89 |
| database growth a month | 22 MB | 221 MB | 1105 MB |
| model usage rows a month | 15400 | 154000 | 770000 |
| memory for the worker (models loaded) | 2462 MB (one worker; 1 worker) | 2462 MB (one worker; 1 worker) | 2462 MB (one worker; 2+ workers if reads queue) |

**Reading it:** the sorter is free (under a millisecond a mail). The only heavy local work is reading images: about 21.12 processor seconds a page and about 2462 MB of memory once the models are loaded. At 50 companies that is about 4.11 cores busy at the busiest hour (3 times the 9-hour average), and one worker holding the models is about 2.4 GB, so scans, not mail volume, size the server. The processor figure counts every thread (the readers run in parallel), so a page takes about 9.65 s of wall time on 18 cores. The numbers above were measured while other jobs (the cache probe, other agents) shared the machine; a quiet host will be somewhat faster. [measured and calculated]

## 10. Fixed monthly costs (line items; a figure only where one is known)

| item | figure | basis |
|---|---|---|
| Hosting: processor | _owner to fill_ | size from section 9: the worker's image reading is the only heavy job; the rest is light |
| Hosting: memory | _owner to fill_ | about 2462 MB for one worker with the OCR models loaded, plus the API, the web app, Postgres and Redis |
| Hosting: database disk | _owner to fill_ | growth a month: 22 MB (1 co.), 221 MB (10 co.), 1105 MB (50 co.) [calculated]; at an assumed USD 0.115 per GB-month the first month of 50 companies is under USD 0.12 |
| Object storage (files and attachments) | USD 0.023 per GB-month [assumed list price] | an RFQ with attachments holds about 1.04 MB; 50 companies × 1,100 RFQs a month ≈ 56.1 GB added a month [calculated] |
| Backups | _owner to fill_ | `pnpm backup` bundles the database and the files; the size is the database plus the object store, so it follows the two lines above |
| System email (alerts, links) | _owner to fill_ | no volume figure measured; the system mail is code-built text |
| WhatsApp (Meta), per message | UAE service message USD 0.0157; utility template USD 0.0157 (Bahrain 0.0091, Kuwait 0.044) [published, Meta rate card effective 1 Oct 2026] | the first 1,000 service messages a month per number are free; the per-RFQ counts are assumed in section K |
| Anthropic model use | see sections 5 and 6 | a variable cost, not a fixed one |
| Domain, TLS certificate, monitoring, error tracking | _owner to fill_ | not measured |

## 11. Cost levers and their savings

A lever may not trade away price-reading accuracy, so none of these changes which model reads a partner price, which pages are read as images, or what the second reading checks. The savings are for a **typical coordinator** (USD 21.68 a month) unless stated. Each is a proposal, not built.

| lever | saving | tag | accuracy effect |
|---|---|---|---|
| Use the 1-hour cache on the Sonnet tasks (partner-quote, vision-read). Per month for a company of 2 / 5 / 20 coordinators, alone on the key (section 8); the cache mark needs a lifetime setting, a small code change; the written prefix costs 2 times input instead of 1.25. | USD 10.90 a month | calculated | none: same prompts, same model (shown here for the 2-coordinator company: USD 16.04 for 5, USD 11.25 for 20) |
| Ask for a shorter answer from partner-quote: the call writes about 1162 tokens (the field list and the evidence sentences); 25% shorter evidence copy. Needs a prompt version, a re-recording and an eval check (W6). Per typical coordinator. | USD 1.79 a month | calculated | none only if the grounding check and the evals still pass: not proven; 25% is an assumption |
| Keep every company on one API key and one workspace (already so): the shared prefix gives over 95% hits from about 10 companies (section 8). Saving against each company alone, per typical 5-coordinator company, at 10 companies on the key. | USD 17.28 a month | calculated | none |
| Read mood once for the first customer mail together with the enquiry (one call, not two). A product decision (decision 37 item 3 reads mood on every customer mail). Per typical coordinator. | USD 0.03 a month | calculated | none for prices; the mood label would come from the enquiry call |
| Skip the second reading of an image when arithmetic already proves the quote (already so). An assumed further 30% of second readings avoided. Per typical coordinator. | USD 0.28 a month | calculated | none if the proof is the existing arithmetic check |
| Send a text PDF as plain text without the rebuilt-table addendum where the table is simple (about 210 tokens a page). Per typical coordinator. | USD 0.03 a month | calculated | could change reading of a table; the rate-sheet check found the addendum helps, so this is listed only to show it is small |
| Turn aqeel-polish off (already off by default) | USD 0.00 a month (under half a cent) | measured | none; saves nothing today |

**Not a lever:** moving partner-quote or vision reads from Sonnet to Haiku would cut the call cost by about 95% and is excluded because it trades away price-reading accuracy. **Where the money is:** 95% of a typical coordinator's model bill is the partner-reply reads, so the lever with the most reach is how many partners are asked and how many replies arrive as scans, which the owner sets by pricing, not by code.

## 12. What is not measured, and how to refresh

- **Real mail was not used** (W14: cost is measured on made-up mail of realistic length). Real mail with attachments, real names (placeholders) and real partner replies will move the partner-quote output length. Run `measure` after live use and the tables follow; the tags above change nothing.
- **The reply mix, partners asked, response rate, scan share, Aqeel use, WhatsApp share and working days are assumptions** (every one is a row in the CSV with the tag `assumed`). Edit the figures in `tools/scripts/lib/unit-economics-report.ts` (the `mix`, `respRate`, `profs` and `coordMix` constants) or replace them with real counts from the `llm_usage` table.
- **The second reading share is assumed (50%).** A live stream will show it in `llm_usage` as the ratio of `vision-read-second` rows to `vision-read` rows.
- **A failed read is billed.** 0 call(s) in this run stopped at the output limit (the enquiry call's 1,500-token cap on a very long mail); the product treats that as a failed read and the rules read the mail, but the tokens are paid. The enquiry's output on realistic mail is already about 590 tokens, a third of the cap, so a heavy mail can hit it.
- **The call map was read from the code** (which calls fire in which scenario); it was not re-proved by a run here. Where it says "no model" (approvals, learning, onboarding, sorting) the usage log has no rows for it, which agrees.
- **Cache sharing across companies** depends on how Anthropic scopes the cache; section 8 shows both the alone and the shared case.
- **The load is measured per unit of work and calculated up to 1, 10 and 50 companies; it is not a replay of whole mail days through the worker and the database.** A full replay (a seeded stack with 50 companies) would add the database's processor and the queue behaviour; the units here are what such a replay would be made of. The load was also measured with other work running, on one machine.

Rebuild: `pnpm exec tsx tools/scripts/unit-economics.ts report`.
