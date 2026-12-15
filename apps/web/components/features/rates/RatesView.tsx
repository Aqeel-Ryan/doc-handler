'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { money } from '@/lib/sourcing';
import { BASIS_WORDS, KIND_WORDS, MODE_WORDS, PROBLEM_WORDS, SECTION_WORDS, SHEET_MODES, STATUS_WORDS, type SheetDetail, type SheetChoices, type SheetMode, type SheetPreview, type SheetRow } from '@/lib/rates';
import { Card, Icon, Latin, StatusPill } from '@/components/ui';
import { T, TD, useTr, useTrD } from '@/components/T';

/** The company's own rate sheets. Everyone reads the list; the Owner and coordinators (rates.manage) upload, activate and throw away drafts (the API decides, the page only hides the controls). */
export function RatesView({ sheets, canManage, today }: { sheets: SheetRow[]; canManage: boolean; today: string }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  async function act(path: string, method: string, ok: string) {
    setMsg(null);
    const r = await apiFetch(path, json(method)).catch(() => null);
    if (!r) return setMsg({ ok: false, text: tr('The service is not answering. Try again in a moment.') });
    if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
    setMsg({ ok: true, text: ok });
    router.refresh();
  }
  const valid = (s: SheetRow) => (s.validTo ? tr('{from} to {to}', { from: s.validFrom, to: s.validTo }) : tr('from {from}', { from: s.validFrom }));

  return (
    <div className="stack">
      <Card as="section" className="section-card" aria-labelledby="rs-h" data-testid="rate-sheets">
        <h2 id="rs-h"><T>Your rate sheets</T></h2>
        <p className="lead"><T>These are your own price lists. A sheet becomes a price on an RFQ only when someone presses “Use my rate sheets” there, and every number in that price traces to a line of the sheet. Spot has no carrier rates of its own.</T></p>
        {!canManage && <p className="note-box" data-testid="rates-readonly"><Icon name="lock" /><span><T>Only the Owner and coordinators can change rate sheets.</T></span></p>}
        {sheets.length === 0 ? <p className="muted" style={{ margin: 0 }} data-testid="rates-empty"><T>No rate sheet yet.</T></p> : (
          <div className="table-wrap">
            <table className="stack-table" aria-label={tr('Rates')} data-testid="rates-table">
              <thead><tr><th><T>Name</T></th><th><T>Mode</T></th><th><T>Version</T></th><th><T>State</T></th><th><T>Valid</T></th><th><T>Lines</T></th><th><T>Charges</T></th><th><span className="visually-hidden"><T>Actions</T></span></th></tr></thead>
              <tbody>
                {sheets.map((s) => (
                  <tr key={s.id} data-testid="rates-row" data-name={s.name} data-status={s.status} data-version={s.version}>
                    <td data-label={tr('Name')} dir="auto"><b>{s.name}</b></td>
                    <td data-label={tr('Mode')}><Latin>{s.mode}</Latin></td>
                    <td data-label={tr('Version')}><Latin>{s.version}</Latin></td>
                    <td data-label={tr('State')}>{s.status === 'active' ? <StatusPill tone="ok" icon="check">{trd(STATUS_WORDS.active!)}</StatusPill> : s.status === 'draft' ? <StatusPill tone="wait" icon="clock">{trd(STATUS_WORDS.draft!)}</StatusPill> : <StatusPill tone="neutral" icon="clock">{trd(STATUS_WORDS.superseded!)}</StatusPill>}</td>
                    <td data-label={tr('Valid')}><Latin>{valid(s)}</Latin>{s.validTo && s.validTo < today && <div className="small muted"><T>Expired</T></div>}</td>
                    <td data-label={tr('Lines')}><Latin>{s.lines}</Latin></td>
                    <td data-label={tr('Charges')}><Latin>{s.surcharges}</Latin></td>
                    <td className="action-col">
                      <button type="button" className="button small" data-testid="rates-view" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? <T>Hide the lines</T> : <T>View the lines</T>}</button>
                      {canManage && s.status === 'draft' && <>{' '}<button type="button" className="button small primary" data-testid="rates-activate" onClick={() => void act(`/rates/sheets/${encodeURIComponent(s.id)}/activate`, 'POST', tr('The sheet is active.'))}><Icon name="check" size={16} /><T>Activate</T></button>{' '}
                        <button type="button" className="button small danger" data-testid="rates-discard" onClick={() => void act(`/rates/sheets/${encodeURIComponent(s.id)}`, 'DELETE', tr('The draft was thrown away.'))}><Icon name="trash" size={16} /><T>Throw away</T></button></>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {open && <SheetLines key={open} id={open} />}
      </Card>
      {msg && <p className={msg.ok ? 'notice' : 'form-error'} role={msg.ok ? 'status' : 'alert'} data-testid="rates-msg" style={{ margin: 0 }}>{msg.text}</p>}
      {canManage && <Upload today={today} />}
    </div>
  );
}

/** The lines of one sheet with the places as they were resolved (name and code). */
function SheetLines({ id }: { id: string }) {
  const tr = useTr();
  const [d, setD] = useState<SheetDetail | null | 'error'>(null);
  const [asked, setAsked] = useState(false);
  if (!asked) { setAsked(true); void apiFetch(`/rates/sheets/${encodeURIComponent(id)}`).then(async (r) => setD(r.ok ? ((await r.json()) as SheetDetail) : 'error')).catch(() => setD('error')); }
  if (d === null) return <p className="muted" role="status"><T>Loading…</T></p>;
  if (d === 'error') return <p className="form-error" role="alert"><T>The service is not answering. Try again in a moment.</T></p>;
  return (
    <div className="stack" data-testid="sheet-lines">
      <h3 dir="auto"><T vars={{ name: d.name, version: d.version }}>{'{name}, version {version}'}</T></h3>
      <div className="table-wrap">
        <table className="stack-table" data-testid="sheet-lines-table">
          <thead><tr><th><T>Line</T></th><th><T>From</T></th><th><T>To</T></th><th><T>Size or truck</T></th><th><T>Part</T></th><th><T>Rate</T></th><th><T>Minimum</T></th><th><T>Weight break</T></th><th><T>Transit time</T></th><th><T>What it is</T></th></tr></thead>
          <tbody>
            {d.rateLines.map((l) => (
              <tr key={l.id} data-testid="sheet-line" data-line={l.lineNo}>
                <td data-label={tr('Line')}><Latin>{l.lineNo}</Latin></td>
                <td data-label={tr('From')} dir="auto">{l.origin.name} <Latin>({l.origin.code})</Latin></td>
                <td data-label={tr('To')} dir="auto">{l.destination.name} <Latin>({l.destination.code})</Latin></td>
                <td data-label={tr('Size or truck')}>{l.equipmentKey ? <Latin>{l.equipmentKey}</Latin> : <span className="muted"><T>Any</T></span>}</td>
                <td data-label={tr('Part')}><TD>{SECTION_WORDS[l.section] ?? l.section}</TD></td>
                <td data-label={tr('Rate')}><b><Latin>{d.currency} {money(l.amount)}</Latin></b> <span className="small muted"><TD>{BASIS_WORDS[l.basis] ?? l.basis}</TD></span></td>
                <td data-label={tr('Minimum')}>{l.minCharge != null ? <Latin>{d.currency} {money(l.minCharge)}</Latin> : <span className="muted">-</span>}</td>
                <td data-label={tr('Weight break')}>{l.breakFrom != null ? l.breakTo != null ? <T vars={{ from: l.breakFrom, to: l.breakTo }}>{'{from} to {to} kg'}</T> : <T vars={{ from: l.breakFrom }}>{'{from} kg and above'}</T> : <span className="muted">-</span>}</td>
                <td data-label={tr('Transit time')}>{l.transitDays != null ? <T vars={{ n: l.transitDays }}>{'{n|day}'}</T> : <span className="muted"><T>Not stated</T></span>}</td>
                <td data-label={tr('What it is')} dir="auto">{l.label}{l.carrier ? ` · ${l.carrier}` : ''}{l.scope ? ` · ${l.scope}` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.surchargeLines.length > 0 && (
        <div className="table-wrap">
          <table className="stack-table" data-testid="sheet-surcharges-table">
            <thead><tr><th><T>Line</T></th><th><T>Kind</T></th><th><T>Part</T></th><th><T>Charge</T></th><th><T>Amount</T></th><th><T>Applies to</T></th></tr></thead>
            <tbody>
              {d.surchargeLines.map((x) => (
                <tr key={x.id} data-testid="sheet-surcharge" data-line={x.lineNo}>
                  <td data-label={tr('Line')}><Latin>{x.lineNo}</Latin></td>
                  <td data-label={tr('Kind')}><TD>{KIND_WORDS[x.kind] ?? x.kind}</TD>{x.kind === 'border' && (x.fromCountry || x.toCountry) && <div className="small muted"><Latin>{x.fromCountry ?? '*'} → {x.toCountry ?? '*'}</Latin></div>}</td>
                  <td data-label={tr('Part')}><TD>{SECTION_WORDS[x.section] ?? x.section}</TD></td>
                  <td data-label={tr('Charge')} dir="auto">{x.label}</td>
                  <td data-label={tr('Amount')}>{x.basis === 'percent_of_freight' ? <b><Latin>{money(x.amount)} %</Latin></b> : <b><Latin>{x.currency} {money(x.amount)}</Latin></b>} <span className="small muted"><TD>{BASIS_WORDS[x.basis] ?? x.basis}</TD></span></td>
                  <td data-label={tr('Applies to')}>{x.appliesTo === 'line' ? <T vars={{ n: x.appliesLineNo ?? '' }}>{'Line {n}'}</T> : <T>Every line</T>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Upload: check the file first (nothing is written), then import it as a draft, then activate it. A line with a problem is shown with its line number and what to do; it is never guessed. */
function Upload({ today }: { today: string }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [f, setF] = useState({ name: '', mode: 'FCL' as SheetMode, currency: 'USD', from: today, to: '' });
  const [csv, setCsv] = useState('');
  const [fromFile, setFromFile] = useState(false); // a chosen file is read as it is; its raw text is not shown ("Check the file" lists any problem by line)
  const [xlsx, setXlsx] = useState<string | null>(null);           // the chosen .xlsx as base64
  const [choices, setChoices] = useState<SheetChoices['sheets'] | null>(null);
  const [sheet, setSheet] = useState<string | null>(null);
  const [preview, setPreview] = useState<SheetPreview | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const body = (skip: boolean) => ({ name: f.name.trim(), mode: f.mode, currency: f.currency.trim().toUpperCase(), ...(xlsx ? { xlsx, ...(sheet ? { sheet } : {}) } : { csv }), validFrom: f.from || null, validTo: f.to || null, ...(skip ? { skipProblems: true } : {}) });
  async function post<D>(path: string, b: unknown): Promise<D | null> {
    setBusy(true); setErr(null);
    const r = await apiFetch(path, json('POST', b)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) { setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.')); return null; }
    return (await r.json()) as D;
  }
  async function choose(file: File | undefined) {
    if (!file) { setFromFile(false); setCsv(''); setXlsx(null); setPreview(null); return; }
    setFromFile(true);
    setPreview(null); setDone(null); setErr(null); setChoices(null); setSheet(null);
    if (/\.xls$/i.test(file.name)) { setXlsx(null); setErr(tr('Save the file as .xlsx or CSV')); return; }
    if (/\.xlsx$/i.test(file.name)) {
      if (file.size > 10 * 1024 * 1024) { setXlsx(null); setErr(tr('The file is larger than 10 MB.')); return; }
      setCsv(''); setXlsx(await toBase64(file)); return;
    }
    setXlsx(null); setCsv(await file.text());
  }
  async function check(pick?: string) {
    setDone(null); setPreview(null);
    const p = await post<SheetPreview | SheetChoices>('/rates/sheets/preview', { ...body(false), ...(pick ? { sheet: pick } : {}) });
    if (!p) return;
    if ('needsSheet' in p) { setChoices(p.sheets); setSheet(null); return; }
    setPreview(p);
  }
  function pickSheet(name: string) { setSheet(name); void check(name); }
  async function run(skip: boolean) {
    const s = await post<{ version: number }>('/rates/sheets', body(skip));
    if (s) { setDone(tr('The sheet “{name}” was added as a draft, version {version}. Check its lines, then activate it.', { name: f.name.trim(), version: s.version })); setPreview(null); setCsv(''); setXlsx(null); setFromFile(false); setChoices(null); setSheet(null); router.refresh(); }
  }
  const ready = f.name.trim().length >= 2 && /^[A-Za-z]{3}$/.test(f.currency.trim()) && (xlsx !== null || csv.trim().length > 0);

  return (
    <Card as="section" className="section-card" aria-labelledby="rs-up" data-testid="rates-upload">
      <h2 id="rs-up"><T>Add a rate sheet</T></h2>
      <p className="lead"><T>Fill in a spreadsheet, save it as CSV or Excel (.xlsx), and choose it here. Spot checks it first and writes nothing until you import. Every place is read the way an RFQ’s places are: one it cannot tell is a problem on its line, never a guess. A new upload with the same name is the next version; it replaces the old one only when you activate it.</T></p>
      <div className="inline-form">
        <label className="field"><span><T>Sheet name</T></span><input className="input" name="sheetName" maxLength={120} value={f.name} onChange={(e) => { setF({ ...f, name: e.target.value }); setPreview(null); }} /></label>
        <label className="field"><span><T>Mode</T></span>
          <select className="input" name="sheetMode" value={f.mode} onChange={(e) => { setF({ ...f, mode: e.target.value as SheetMode }); setPreview(null); }}>
            {SHEET_MODES.map((m) => <option key={m} value={m}>{trd(MODE_WORDS[m])}</option>)}
          </select></label>
        <label className="field"><span><T>Currency</T></span><input className="input" name="sheetCurrency" maxLength={3} dir="ltr" value={f.currency} onChange={(e) => { setF({ ...f, currency: e.target.value.toUpperCase() }); setPreview(null); }} /></label>
        <label className="field"><span><T>Valid from</T></span><input className="input" type="date" name="sheetFrom" dir="ltr" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label className="field"><span><T>Valid to (optional)</T></span><input className="input" type="date" name="sheetTo" dir="ltr" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
      </div>
      <p style={{ margin: 0 }}><a className="task-link" href={`/api/proxy/rates/template?mode=${f.mode}`} download={`rate-sheet-${f.mode}.csv`} data-testid="rates-template"><Icon name="upload" size={18} /> <T>Download the template</T></a></p>
      <label className="field"><span><T>Choose the file</T></span><input className="input" type="file" name="sheetFile" accept=".csv,.xlsx,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => void choose(e.target.files?.[0])} /></label>
      {!fromFile && <label className="field"><span><T>Or paste the file here</T></span>
        <textarea name="sheetCsv" dir="ltr" rows={8} value={csv} onChange={(e) => { setCsv(e.target.value); setXlsx(null); setChoices(null); setSheet(null); setPreview(null); setDone(null); }} /></label>}
      <div className="row-wrap">
        <button type="button" className="button" disabled={busy || !ready} data-testid="rates-check" onClick={() => void check(sheet ?? undefined)}><Icon name="search" /><T>Check the file</T></button>
        {preview && preview.lines > 0 && preview.problems.length === 0 && <button type="button" className="button primary" disabled={busy} data-testid="rates-import" onClick={() => void run(false)}><Icon name="check" /><T>Import as a draft</T></button>}
        {preview && preview.lines > 0 && preview.problems.length > 0 && <button type="button" className="button primary" disabled={busy} data-testid="rates-import-good" onClick={() => void run(true)}><Icon name="check" /><T vars={{ n: preview.lines }}>{'Import the {n} good lines and leave the others out'}</T></button>}
      </div>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }} data-testid="rates-error">{err}</p>}
      {done && <p className="status-line ok" role="status" style={{ margin: 0 }} data-testid="rates-done"><Icon name="check" size={18} />{done}</p>}
      {choices && !preview && (
        <fieldset className="stack" data-testid="rates-sheet-picker" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend><b><T>This workbook has more than one sheet. Choose the one with your rates.</T></b></legend>
          {choices.map((c) => (
            <label key={c.name} className="row-wrap" data-testid="rates-sheet-choice" data-sheet={c.name} style={{ alignItems: 'flex-start', gap: 8 }}>
              <input type="radio" name="sheetPick" value={c.name} checked={sheet === c.name} disabled={busy} onChange={() => pickSheet(c.name)} />
              <span><b dir="auto">{c.name}</b> <span className="muted small"><T vars={{ n: c.rows }}>{'{n|row} with something in them'}</T></span>
                <span className="small muted" dir="auto" style={{ display: 'block' }}>{c.firstRow.join(' | ')}</span></span>
            </label>
          ))}
        </fieldset>
      )}
      {preview && (
        <div className="stack" data-testid="rates-preview" role="status">
          {preview.source && (
            <div className="muted small" data-testid="rates-source">
              <div dir="auto"><T vars={{ sheet: preview.source.sheet, row: preview.source.headerRow }}>{'Sheet “{sheet}”: the column names are on row {row}.'}</T>{preview.source.notes.some((n) => n.code === 'rows_above_header') && <> <T>The rows above them were skipped.</T></>}</div>
              {preview.source.mergedCells.length > 0 && <div data-testid="rates-merged-note"><T>Merged cells are filled in for you</T> <Latin>({preview.source.mergedCells.slice(0, 6).join(', ')}{preview.source.mergedCells.length > 6 ? ', …' : ''})</Latin></div>}
              {preview.source.notes.some((n) => n.code === 'sheet_cut') && <div><T>Only the first 5000 rows and 60 columns of the sheet were read.</T></div>}
            </div>
          )}
          <p style={{ margin: 0 }}><b><T vars={{ rows: preview.rows, lines: preview.lines, charges: preview.surcharges, version: preview.version }}>{'{rows|row} read: {lines} rate lines and {charges} charges can be imported, as version {version}.'}</T></b></p>
          {preview.replaces && <p className="muted small" style={{ margin: 0 }}><T vars={{ version: preview.replaces.version }}>{'Version {version} stays the active sheet until you activate this one.'}</T></p>}
          {preview.problems.length > 0 && (
            <div className="notice" data-testid="rates-problems">
              <p style={{ margin: '0 0 6px' }}><b><T>These lines have a problem and will be left out. Fix them in the file and check again.</T></b></p>
              <ul style={{ margin: 0, paddingInlineStart: 22 }}>
                {preview.problems.map((p, i) => (
                  <li key={i} data-line={p.line} data-code={p.code}>
                    {preview.source ? <T vars={{ line: p.line }}>{'Row {line}:'}</T> : <T vars={{ line: p.line }}>{'Line {line}:'}</T>} <span dir="auto">{PROBLEM_WORDS[p.code] ? <TD vars={p.params}>{PROBLEM_WORDS[p.code]!}</TD> : p.message}</span>
                    {p.suggestions && p.suggestions.length > 0 && <span className="small muted" data-testid="rates-suggestions"> <T>Did you mean:</T> <span dir="auto">{p.suggestions.map((s) => `${s.name} (${s.code})`).join('; ')}</span></span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

/** The file as base64 (no data: prefix), read in pieces so a 10 MB workbook does not blow the argument limit of String.fromCharCode. */
async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
