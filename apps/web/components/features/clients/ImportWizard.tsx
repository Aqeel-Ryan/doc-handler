'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

interface Preview { headers: string[]; sample: string[][]; rows: number; suggested: Record<string, number>; fields: string[] }
interface Report { total: number; ok: number; warn: number; skip: number; rows: Array<{ line: number; status: 'ok' | 'warn' | 'skip'; messages: string[]; client?: { name: string } }>; added?: number }
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

/** Three steps: choose the file (the columns are guessed), look at the report for every row, then save. The same file goes up each time; the server keeps nothing between steps. */
export function ImportWizard({ t }: { t: Record<string, string> }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [pre, setPre] = useState<Preview | null>(null);
  const [map, setMap] = useState<Record<string, number>>({});
  const [report, setReport] = useState<Report | null>(null);
  const [done, setDone] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(path: string, extra: Record<string, string> = {}) {
    const f = new FormData();
    f.set('file', file!);
    for (const [k, v] of Object.entries(extra)) f.set(k, v);
    return apiFetch(path, { method: 'POST', body: f });
  }
  async function check() {
    setBusy(true); setErr(null); setReport(null); setPre(null);
    const r = await send('/clients/import/preview');
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    const p = (await r.json()) as Preview;
    setPre(p); setMap(p.suggested);
  }
  const mapping = () => JSON.stringify(map);
  async function validate() {
    setBusy(true); setErr(null);
    const r = await send('/clients/import/validate', { mapping: mapping() });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setReport((await r.json()) as Report);
  }
  async function commit() {
    setBusy(true); setErr(null);
    const r = await send('/clients/import/commit', { mapping: mapping() });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setDone((await r.json()) as Report); setReport(null); router.refresh();
  }

  if (done) return <Card as="section" style={{ padding: 20 }}><p data-testid="import-done" className="notice ok">{fill(t.cl_imp_done, { n: done.added ?? 0 })}</p><button className="button" onClick={() => { setDone(null); setPre(null); setFile(null); }}>{t.cl_imp_again}</button></Card>;
  const ready = (report?.ok ?? 0) + (report?.warn ?? 0);
  return (
    <>
      {err && <p className="form-error" role="alert">{err}</p>}
      <Card as="section" style={{ padding: 20, marginBlockEnd: 16 }}>
        <label className="stack" style={{ gap: 4 }}>{t.cl_imp_file}
          <input className="input" name="file" data-testid="import-file" type="file" accept=".csv,.txt,.xlsx" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPre(null); setReport(null); }} /></label>
        <button className="button primary" data-testid="import-check" disabled={!file || busy} onClick={check}>{t.cl_imp_check}</button>
      </Card>
      {pre && (
        <Card as="section" style={{ padding: 20, marginBlockEnd: 16 }} data-testid="mapping">
          <h2>{t.cl_imp_cols}</h2>
          <div className="stack" style={{ maxInlineSize: 520 }}>
            {pre.fields.map((f) => (
              <label key={f} className="stack" style={{ gap: 4 }}>{t[`cl_f_${f}`]}
                <select className="input" name={`map-${f}`} value={map[f] ?? -1} onChange={(e) => { const v = Number(e.target.value); setMap((m) => { const n = { ...m }; if (v < 0) delete n[f]; else n[f] = v; return n; }); setReport(null); }}>
                  <option value={-1}>{t.cl_imp_skip_col}</option>
                  {pre.headers.map((h, i) => <option key={i} value={i}>{h || `#${i + 1}`}</option>)}
                </select></label>
            ))}
          </div>
          <h3>{t.cl_imp_sample}</h3>
          <div className="table-wrap"><table><thead><tr>{pre.headers.map((h, i) => <th key={i} dir="auto">{h}</th>)}</tr></thead><tbody>{pre.sample.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} dir="auto">{c}</td>)}</tr>)}</tbody></table></div>
          <button className="button primary" data-testid="import-validate" disabled={busy || map.name === undefined} onClick={validate}>{t.cl_imp_report}</button>
        </Card>
      )}
      {report && (
        <Card as="section" style={{ padding: 20 }} data-testid="report">
          <p data-testid="report-summary">{fill(t.cl_imp_summary, { total: report.total, ok: report.ok, warn: report.warn, skip: report.skip })}</p>
          <div className="table-wrap"><table><thead><tr><th>{t.cl_imp_line}</th><th>{t.cl_imp_status}</th><th /></tr></thead>
            <tbody>{report.rows.filter((r) => r.status !== 'ok').slice(0, 200).map((r) => <tr key={r.line} data-status={r.status}><td>{r.line}</td><td>{t[`cl_s_${r.status}`]}</td><td dir="auto">{r.messages.join(' ')}</td></tr>)}</tbody></table></div>
          {ready > 0 ? <button className="button primary" data-testid="import-commit" disabled={busy} onClick={commit}>{fill(t.cl_imp_save, { n: ready })}</button> : <p className="muted">{t.cl_imp_nothing}</p>}
        </Card>
      )}
    </>
  );
}
