---
type: reference
status: current
summary: "Tables, example queries and caveats of the GCC tariff lookup database built from two PDFs."
aliases: ["Customs lookup"]
tags: [marsa/tools, marsa/customs]
---
# marsa_customs_lookup.sqlite

Built only from the two PDFs in this folder. Nothing was added from outside.

## Tables
- `tariff_lines` (13,958 rows): one row per 12-digit code. Columns: `code12`, `hs6`, `hs8`, `chapter`, `heading_no`, `description_en/ar`, `path_en/ar` (heading > parent lines > line, as printed), `duty_printed`, `duty_percent`, `is_prohibited`, `is_special_goods`, `unit_*_printed`, `unit_amount`, `unit_column_header_*`, `page`.
- `tariff_headings` (1,269): four-digit headings with English and Arabic text.
- `tariff_fts`: full-text search over English and Arabic descriptions.
- `guide_toc` (33) and `guide_import_items` (27): the GCC procedures guide's table of contents and its Section 01 Import (controls, documents to attach, requirements, procedures), Arabic as printed with an unofficial English gloss.
- `meta`: sources, edition notes, coverage, known gaps.

## Example queries
- Exact code: `SELECT * FROM tariff_lines WHERE code12 = '020110000001';`
- Prohibited marking: `SELECT code_display, description_en FROM tariff_lines WHERE is_prohibited = 1;`
- Search: `SELECT code12, description_en FROM tariff_fts WHERE tariff_fts MATCH 'ivory';`

## Read before relying on it
- The tariff pages are headed 2022 although the file name says 2026. Edition not confirmed.
- `is_prohibited` and `is_special_goods` only reflect what the tariff prints in the duty/unit columns.
- The unit column header is "وحدة الاستيفاء" on most pages and "الحد الأدنى للإستيفاء" on the tobacco pages; `unit_column_header_ar` records which applies per line.
- The guide's Arabic was transcribed by reading the page images (its text layer is corrupted). Only the table of contents and Section 01 are included.
- Not included: tariff section/chapter notes, the other guide sections, any permit or ministry mapping (not in these files).
- Rebuild scripts are in `build/`.
