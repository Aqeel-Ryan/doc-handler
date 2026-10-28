import pdfplumber, json, re, unicodedata, sys
SRC, OUT, A, B = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
COLS = [(5,58,'duty'),(58,114,'unit'),(114,283,'en'),(283,474,'ar'),(474,546,'code'),(546,589,'hno')]
def col_of(x):
    for a,b,n in COLS:
        if a<=x<b: return n
    return None
PERSIAN = {'\u06cc':'\u064a','\u06a9':'\u0643','\u06be':'\u0647','\u06c1':'\u0647','\u06d3':'\u064a','\u0649':'\u0649'}
def fix_tok(t):
    if re.search(r'[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]',t): t=t[::-1]
    t=unicodedata.normalize('NFKC',t)
    return ''.join(PERSIAN.get(c,c) for c in t)
def ar_fix(words, skip_ascii=False):
    lines={}
    for w in words:
        lines.setdefault(round(w['top']/4),[]).append(w)
    out=[]
    for k in sorted(lines):
        ws=sorted(lines[k],key=lambda w:-w['x0'])
        toks=[]
        for w in ws:
            if skip_ascii and re.fullmatch(r'[A-Za-z%.]+',w['text']): continue
            toks.append(fix_tok(w['text']))
        out.append(' '.join(toks))
    return ' '.join(x for x in out if x)
def ascii_toks(words):
    return ' '.join(w['text'] for w in sorted(words,key=lambda w:(round(w['top']/4),w['x0'])) if re.fullmatch(r'[A-Za-z0-9%.,/ -]+',w['text']))
def en_text(words):
    lines={}
    for w in words:
        lines.setdefault(round(w['top']/4),[]).append(w)
    return ' '.join(' '.join(x['text'] for x in sorted(lines[k],key=lambda w:w['x0'])) for k in sorted(lines))
rows_out=[]
pdf=pdfplumber.open(SRC)
for pi in range(A-1,min(B,len(pdf.pages))):
    p=pdf.pages[pi]
    seps=sorted(r['top'] for r in p.rects if (r['x1']-r['x0'])>250 and (r['bottom']-r['top'])<3)
    merged=[]
    for s in seps:
        if not merged or s-merged[-1]>2.5: merged.append(s)
    words=p.extract_words()
    for a,b in zip(merged,merged[1:]):
        rw=[w for w in words if a<=(w['top']+w['bottom'])/2<b]
        if not rw: continue
        cells={n:[] for _,_,n in COLS}
        for w in rw:
            c=col_of((w['x0']+w['x1'])/2)
            if c: cells[c].append(w)
        rec={'page':pi+1,'top':round(a,1),
             'duty_en':ascii_toks(cells['duty']),'duty_ar':ar_fix(cells['duty'],True),
             'unit_en':ascii_toks(cells['unit']),'unit_ar':ar_fix([w for w in cells['unit'] if not re.fullmatch(r'[A-Za-z]+',w['text'])]),
             'en':en_text(cells['en']) if cells['en'] else '',
             'ar':ar_fix(cells['ar']) if cells['ar'] else '',
             'code_raw':' '.join(w['text'] for w in sorted(cells['code'],key=lambda w:w['x0'])) if cells['code'] else '',
             'hno':' '.join(w['text'] for w in sorted(cells['hno'],key=lambda w:w['x0'])) if cells['hno'] else ''}
        rows_out.append(rec)
with open(OUT,'w') as f:
    for r in rows_out: f.write(json.dumps(r,ensure_ascii=False)+'\n')
print(len(rows_out),'rows')
