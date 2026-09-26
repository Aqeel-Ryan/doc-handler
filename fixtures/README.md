# doc-handler

![MARSA doc flow](../../images/MARSA-doc-flow.drawio.png)

Goal per PLAN.md: 5 real booking confirmations from each of the top 8 carriers
your target forwarders actually use (40 documents total). Real documents, not
templates — the whole point is measuring how each carrier's actual PDF layout
behaves, and this corpus becomes the permanent extraction regression suite
afterward, so it's worth doing with real files from day one.

## Layout

```
fixtures/booking_confirmations/
├── maersk/
│   ├── case_01/
│   │   ├── input.pdf
│   │   └── expected.json
│   ├── case_02/
│   ...
├── msc/
├── cma_cgm/
├── hapag_lloyd/
├── one/
├── cosco/
├── evergreen/
└── oocl/          <- pick your actual top 8; these are just the ones
                       named in the product doc plus common GCC-lane carriers
```

Carrier slugs are lowercase, underscore-separated, and must match whatever
you pass to `--top-carriers` on the command line.

## `expected.json` — hand-labelled, once, by a human who can read the PDF

```json
{
  "vessel": "MAERSK KOWLOON",
  "voyage": "441W",
  "etd_utc": "2026-10-10T16:00:00Z",
  "si_cutoff_utc": "2026-10-09T02:00:00Z",
  "vgm_cutoff_utc": "2026-10-08T06:00:00Z",
  "cy_cutoff_utc": "2026-10-10T00:00:00Z",
  "dg_cutoff_utc": null,
  "booking_cutoff_utc": null
}
```

Rules for labelling:
- Convert everything to UTC yourself when you label it — don't leave this to
  the model to get right on both sides of the comparison.
- `null` means "not on this document," not "couldn't find it." If you're not
  sure whether a document has a DG cutoff, check the PDF again rather than
  guessing null.
- Use the *port of loading's* timezone to convert local times to UTC unless
  the document states a different convention explicitly.

This file is the only place ground truth lives. If a label turns out wrong
after the fact, fix it here and re-run — don't patch the script's comparison
logic to work around a bad label.
