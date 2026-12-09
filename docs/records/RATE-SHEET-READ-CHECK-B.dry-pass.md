# Rate sheets read by the product's reader, three ways (round 5.1b, dry pass: replay only)

The partner-quote reader of a partner's reply (`readPartnerQuoteFromImagesDetailed`, task `vision-read`, prompt `vision-read-quote`; no prompt change), one reading a lane, on 8 of the 15 sheets (8 lanes, each read three ways). Live calls: 0 answered, 0 refused/failed; cost from the usage log USD 0.0000 (cap USD 4).

**Hard stop: wrong money figures: 0.**

| way | right | wrong | blank | not recorded yet |
|---|---|---|---|---|
| (a) today's text | 0 | 0 | 0 | 8 |
| (b) the wired path | 0 | 0 | 0 | 8 |

## By sheet (right / wrong / blank / not recorded: (a) | (b) | (c))

| sheet | lanes | (a) today's text | (b) the wired path | (c) images |
|---|---|---|---|---|
| rs-b01 | 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 0 |
| rs-b02 | 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 0 |
| rs-b05 | 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 0 |
| rs-b06 | 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 0 |
| rs-b07 | 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 0 |
| rs-b09 | 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 0 |
| rs-b11 | 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 0 |
| rs-b15 | 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 1 | 0 / 0 / 0 / 0 |

## Left out

- rs-b03 (Skyline Cargo Agency): no lane the reader's context can express (found by the shape of the figures)
- rs-b04 (Najd Haulage Co.): no lane the reader's context can express (found by the shape of the figures)
- rs-b08 (Gulf Atlas Lines): no lane the reader's context can express (found by the shape of the figures)
- rs-b10 (Pearl Gulf Consolidators): no lane the reader's context can express (found by the shape of the figures)
- rs-b12 (Falcon Air Gulf): no lane the reader's context can express (found by the shape of the figures)
- rs-b13 (Silkway Container Lines): no lane the reader's context can express (found by the shape of the figures)
- rs-b14 (Dune Feeder Services): no lane the reader's context can express (found by the shape of the figures)

## Every lane

| sheet | lane | truth | (a) | (b) | (c) |
|---|---|---|---|---|---|
| rs-b01 | Shanghai > Dammam (40GP) | 2260 | not recorded yet pending | not recorded yet pending | not read |
| rs-b02 | Shenzhen > Jebel Ali (40HC) | 2120 | not recorded yet pending | not recorded yet pending | not read |
| rs-b05 | Rotterdam > Jebel Ali (20GP) | 1230 | not recorded yet pending | not recorded yet pending | not read |
| rs-b06 | Mundra > Jebel Ali (20GP) | 450 | not recorded yet pending | not recorded yet pending | not read |
| rs-b07 | Ningbo > Dammam (20GP) | 1270 | not recorded yet pending | not recorded yet pending | not read |
| rs-b09 | Jebel Ali > Hamburg (20OT) | 3150 | not recorded yet pending | not recorded yet pending | not read |
| rs-b11 | Ningbo > Dammam (40HC) | 2360 | not recorded yet pending | not recorded yet pending | not read |
| rs-b15 | Valencia > Jeddah (20GP) | 1080 | not recorded yet pending | not recorded yet pending | not read |


## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **16**, expected about **USD 0.3507** at the earlier runs' average cost per call.
This script's cap: 200 calls or USD 4 (MAX_CALLS / MAX_USD; the client stops at USD 3.96 spent). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| vision-read | claude-sonnet-5-5 | 16 | 16 | 1 | 0.021917 | 0.3507 | 40 earlier calls (IMAGE-RECORDING-RUN.md, RUN2.md) |

Calls by way (a request that two ways share, for example a page sent as an image in (b) and in (c), is recorded once): (a) 8, (b) 8, (c) 0; distinct in all 16.
The expected cost uses the vision-read average of the earlier image runs (USD 0.0219 a call); a call with no image (the text ways) costs less, so it is an upper bound.
