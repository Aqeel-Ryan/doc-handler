import json, re, sqlite3, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from guide_data import TOC, IMPORT_01, EDITION_AR

OUT = sys.argv[1]
rows = [json.loads(l) for l in open(os.path.join(os.path.dirname(__file__), 'rows_v2.jsonl'))]

CODE_RE = re.compile(r'^\d\d \d\d \d\d \d\d \d\d \d\d$')
HNO_RE = re.compile(r'^(\[)?\s*(\d\d)\.\s*(\d\d?)\s*(\])?$')

if os.path.exists(OUT):
    os.remove(OUT)
db = sqlite3.connect(OUT)
db.executescript('''
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE tariff_headings(
  heading_no TEXT PRIMARY KEY,      -- as printed, e.g. 02.01
  chapter INTEGER NOT NULL,
  bracketed INTEGER NOT NULL,       -- 1 if the heading number is printed in [ ]
  description_en TEXT, description_ar TEXT, page INTEGER);
CREATE TABLE tariff_lines(
  code12 TEXT PRIMARY KEY,          -- 12 digits, no spaces
  code_display TEXT NOT NULL,       -- as printed, e.g. 02 01 10 00 00 01
  chapter INTEGER NOT NULL,
  heading_no TEXT,                  -- heading the line sits under on the page
  hs6 TEXT NOT NULL, hs8 TEXT NOT NULL,
  description_en TEXT, description_ar TEXT,
  path_en TEXT, path_ar TEXT,       -- heading > parent lines > this line, as printed
  duty_printed TEXT,                -- duty cell as printed (e.g. 5%, 0%, 100%, PROHIBITED, Special Goods)
  duty_percent REAL,                -- numeric value when the cell is a percentage
  is_prohibited INTEGER NOT NULL,   -- 1 if the tariff prints PROHIBITED / ممنوع استيراده on the line
  is_special_goods INTEGER NOT NULL,-- 1 if the tariff prints Special Goods / سلع خاصة
  unit_en_printed TEXT, unit_ar_printed TEXT,
  unit_amount REAL,                 -- number printed in the unit cell, if any
  unit_column_header_ar TEXT, unit_column_header_en TEXT,
  page INTEGER NOT NULL);
CREATE INDEX idx_lines_hs6 ON tariff_lines(hs6);
CREATE INDEX idx_lines_hs8 ON tariff_lines(hs8);
CREATE INDEX idx_lines_heading ON tariff_lines(heading_no);
CREATE INDEX idx_lines_chapter ON tariff_lines(chapter);
CREATE INDEX idx_lines_flag ON tariff_lines(is_prohibited, is_special_goods);
CREATE VIRTUAL TABLE tariff_fts USING fts5(code12 UNINDEXED, description_en, description_ar, path_en);
CREATE TABLE guide_toc(code TEXT PRIMARY KEY, title_ar TEXT NOT NULL, printed_page INTEGER NOT NULL);
CREATE TABLE guide_import_items(
  id INTEGER PRIMARY KEY, section_code TEXT NOT NULL,
  kind TEXT NOT NULL,               -- control | document_to_attach | requirement | procedure (the guide's own headings)
  seq INTEGER NOT NULL, text_ar TEXT NOT NULL,
  text_en_gloss TEXT,               -- unofficial gloss, not part of the source
  printed_page INTEGER NOT NULL);
''')

def lead_level(s):
    m = re.match(r'^[\s-]*', s)
    return m.group(0).count('-') if m else 0
def strip_dashes(s):
    return re.sub(r'^[\s-]+', '', s).strip()

def clean(s): return re.sub(r'\s+', ' ', s or '').strip()

heading = None; heading_en = ''; heading_ar = ''
stack = []   # (level, en, ar)
unit_hdr_ar = ''; unit_hdr_en = ''
n_lines = 0; skipped = []
for r in rows:
    en = clean(r['en']); ar = clean(r['ar'])
    if en == 'DESCRIPTION':                       # column header row repeated on each page
        unit_hdr_ar = clean(r['unit_ar']); unit_hdr_en = clean(r['unit_en']); continue
    m = HNO_RE.match(r['hno'].strip())
    has_code = bool(CODE_RE.match(r['code_raw'].strip()))
    if m:
        hn = f"{m.group(2)}.{m.group(3).ljust(2, '0')}"   # source prints 51.10 as 51.1
        db.execute('INSERT OR IGNORE INTO tariff_headings VALUES(?,?,?,?,?,?)',
                   (hn, int(m.group(2)), 1 if m.group(1) else 0, en, ar, r['page']))
        heading, heading_en, heading_ar = hn, en, ar
        stack = []
    if has_code:
        code = r['code_raw'].strip()
        c12 = code.replace(' ', '')
        lvl = lead_level(en)
        parents = [x for x in stack if x[0] < max(lvl, 1)] if lvl else list(stack)
        path_en = ' > '.join([heading_en] + [x[1] for x in parents] + [strip_dashes(en)]) if heading else strip_dashes(en)
        path_ar = ' > '.join([heading_ar] + [x[2] for x in parents] + [strip_dashes(ar)]) if heading else strip_dashes(ar)
        d_en = clean(r['duty_en']); u_en = clean(r['unit_en']); u_ar = clean(r['unit_ar'])
        printed = d_en
        if d_en == 'Special' and u_en == 'Goods': printed = 'Special Goods'
        pm = re.fullmatch(r'(\d+(?:\.\d+)?)\s*%', d_en)
        prohibited = int('PROHIBITED' in (d_en, u_en) or 'ممنوع' in u_ar)
        special = int(('Special' in d_en and 'Goods' in u_en) or u_en == 'Special Goods')
        if prohibited and d_en == 'PROHIBITED': printed = 'PROHIBITED'
        nums = re.findall(r'\d+(?:\.\d+)?', u_en)
        unit_amount = float(nums[0]) if nums and u_en.replace('.', '').isdigit() else None
        try:
            db.execute('INSERT INTO tariff_lines VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', (
                c12, code, int(c12[:2]), heading, c12[:6], c12[:8],
                strip_dashes(en), strip_dashes(ar), path_en, path_ar,
                printed or None, float(pm.group(1)) if pm else None, prohibited, special,
                u_en or None, u_ar or None, unit_amount, unit_hdr_ar or None, unit_hdr_en or None, r['page']))
            db.execute('INSERT INTO tariff_fts VALUES(?,?,?,?)', (c12, strip_dashes(en), strip_dashes(ar), path_en))
            n_lines += 1
        except sqlite3.IntegrityError:
            skipped.append((r['page'], code))
    elif not m and en.startswith('-'):
        lvl = lead_level(en)
        while stack and stack[-1][0] >= lvl: stack.pop()
        stack.append((lvl, strip_dashes(en), strip_dashes(ar)))

for code, t, p in TOC: db.execute('INSERT INTO guide_toc VALUES(?,?,?)', (code, t, p))
for i, (kind, seq, ar, en, pg) in enumerate(IMPORT_01, 1):
    db.execute('INSERT INTO guide_import_items VALUES(?,?,?,?,?,?,?)', (i, '01', kind, seq, ar, en, pg))

meta = {
 'tariff_source_file': 'جدول التعرفة الجمركية المتكاملة لدول مجلس التعاون الخليجي 2026م.pdf',
 'tariff_edition_printed_in_page_header': '2022 (header reads: التعرفة الجمركية المتكاملة لدول مجلس التعاون 2022; the file name says 2026م)',
 'tariff_pdf_pages': '402',
 'guide_source_file': 'الدليل الموحد للاجراءات الجمركية بمنافذ الدخول الاولى بدول مجلس التعاون لدول الخليج العربية.pdf',
 'guide_edition': EDITION_AR,
 'guide_coverage': 'Table of contents (all sections) and section 01 Import (PDF pages 5-7) only. Other sections are not yet structured.',
 'rule': 'Every value comes from the two source PDFs. Nothing was added from outside. Arabic is as printed; text_en_gloss is an unofficial gloss.',
 'not_included': 'Section and chapter notes of the tariff; guide sections other than 01; any permit or ministry mapping (not present in these files).',
}
for k, v in meta.items(): db.execute('INSERT INTO meta VALUES(?,?)', (k, v))
db.commit()
print('lines inserted', n_lines, 'duplicates skipped', skipped[:5], len(skipped))
print('headings', db.execute('select count(*) from tariff_headings').fetchone())
