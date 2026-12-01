'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';
import { PortConfirm, type UncertainPort } from './PortConfirm';
import { T, useTr } from '@/components/T';

interface Preview { sheets: string[]; sheet: string | null; headers: string[]; sample: string[][]; rows: number; suggested: Record<string, number>; fields: string[] }
interface Report { ports: UncertainPort[]; dataset: string; total: number; ok: number; warn: number; skip: number; problems: Array<{ message: string; rows: number }>; rows: Array<{ line: number; status: string; messages: string[] }> }
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

/** The import wizard: read the file, say which column is which, check every row, import the good ones. Same file all three times. */
export function RateWizard({ t, partners, sheets }: { t: Record<string, string>; partners: Array<{ id: string; name: string }>; sheets: Array<{ id: string; name: string; label: string; partner: string; status: string }> }) {
  const tr = useTr();
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [dataset, setDataset] = useState<'rates' | 'surcharges'>('rates');
  const [sheet, setSheet] = useState('');
  const [pre, setPre] = useState<Preview | null>(null);
  const [map, setMap] = useState<Record<string, number>>({});
  const [defaults, setDefaults] = useState({ mode: '', currency: '', basis: '' });
  const [meta, setMeta] = useState({ partner_id: partners[0]?.id ?? '', name: '', label: '', kind: 'contract', valid_from: '', valid_to: '', source_note: '' });
  const [attach, setAttach] = useState(sheets.find((s) => s.status === 'active')?.id ?? '');
  const [rep, setRep] = useState<Report | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const body = (extra: Record<string, string> = {}) => {
    const f = new FormData();
    f.set('file', file!); f.set('dataset', dataset); if (sheet) f.set('sheet', sheet);
    f.set('mapping', JSON.stringify(map));
    f.set('defaults', JSON.stringify({ ...(defaults.mode ? { mode: defaults.mode } : {}), ...(defaults.currency ? { currency: defaults.currency } : {}), ...(defaults.basis ? { basis: defaults.basis } : {}) }));
    for (const [k, v] of Object.entries(extra)) f.set(k, v);
    return f;
  };
  async function call(path: string, form: FormData) {
    setBusy(true); setErr(null);
    const r = await apiFetch(path, { method: 'POST', body: form });
    setBusy(false);
    if (!r.ok) { setErr(await errorText(r)); return null; }
    return r.json();
  }
  async function read(chosen?: string) {
    if (!file) return;
    const f = new FormData(); f.set('file', file); f.set('dataset', dataset); if (chosen ?? sheet) f.set('sheet', chosen ?? sheet);
    const b = (await call('/rates/import/preview', f)) as Preview | null;
    if (b) { setPre(b); setMap(b.suggested); setSheet(b.sheet ?? ''); setRep(null); setMsg(null); }
  }
  return (
    <Card className="card-pad">
      <h2 className="card-title">{t.rt_import}</h2>
      <div className="form-stack" style={{ maxInlineSize: 'none' }}>
        <div className="grid-2" style={{ gap: 8 }}>
          <label className="field"><span>{t.rt_dataset}</span><select className="input" name="dataset" value={dataset} onChange={(e) => { setDataset(e.target.value as 'rates' | 'surcharges'); setPre(null); setRep(null); }}><option value="rates">{t.rt_ds_rates}</option><option value="surcharges">{t.rt_ds_surcharges}</option></select></label>
          <label className="field"><span>{t.rt_file}</span><input className="input" data-testid="rate-file" type="file" accept=".xlsx,.csv,.txt" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPre(null); setRep(null); setSheet(''); }} /></label>
        </div>
        <div className="actions"><button className="button" data-testid="rate-read" disabled={!file || busy} onClick={() => read('')}>{t.rt_read}</button></div>
        {pre && (
          <>
            {pre.sheets.length > 1 && <label className="field"><span>{t.rt_sheet_pick}</span><select className="input" name="sheet" value={sheet} onChange={(e) => { setSheet(e.target.value); read(e.target.value); }}>{pre.sheets.map((s) => <option key={s}>{s}</option>)}</select></label>}
            <h3 style={{ margin: '8px 0 0' }}>{t.rt_columns}</h3>
            <div className="grid-2" style={{ gap: 8 }}>
              {pre.fields.map((f) => (
                <label className="field" key={f}><span>{f.replace('_', ' ')}</span>
                  <select className="input" name={`map-${f}`} value={map[f] ?? -1} onChange={(e) => { const v = Number(e.target.value); setMap((m) => { const n = { ...m }; if (v < 0) delete n[f]; else n[f] = v; return n; }); setRep(null); }}>
                    <option value={-1}>{t.rt_not_in}</option>{pre.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                  </select></label>
              ))}
            </div>
            <p className="small muted" style={{ margin: 0 }}>{t.rt_defaults}:</p>
            <div className="grid-2" style={{ gap: 8 }}>
              {dataset === 'rates' && <label className="field"><span>{t.rt_def_mode}</span><select className="input" name="def-mode" value={defaults.mode} onChange={(e) => setDefaults({ ...defaults, mode: e.target.value })}><option value="">—</option><option value="FCL"><T>FCL</T></option><option value="LCL"><T>LCL</T></option><option value="AIR"><T>AIR</T></option><option value="FTL"><T>FTL</T></option><option value="LTL"><T>LTL</T></option></select></label>}
              <label className="field"><span>{t.rt_def_currency}</span><input className="input" name="def-currency" maxLength={3} value={defaults.currency} onChange={(e) => setDefaults({ ...defaults, currency: e.target.value.toUpperCase() })} /></label>
              {dataset === 'surcharges' && <label className="field"><span>{t.rt_def_basis}</span><input className="input" name="def-basis" placeholder={tr('per container')} value={defaults.basis} onChange={(e) => setDefaults({ ...defaults, basis: e.target.value })} /></label>}
            </div>
            <div className="actions"><button className="button" data-testid="rate-check" disabled={busy} onClick={async () => { const r = (await call('/rates/import/validate', body())) as Report | null; if (r) { setRep(r); setMsg(null); } }}>{t.rt_check}</button></div>
          </>
        )}
        {rep && (
          <div data-testid="rate-report">
            <h3 style={{ margin: '8px 0 4px' }}>{t.rt_report}: {rep.ok} {t.rt_ok} · {rep.warn} {t.rt_warn} · {rep.skip} {t.rt_skip}</h3>
            <PortConfirm ports={rep.ports ?? []} t={t} onDone={async () => { const r = (await call('/rates/import/validate', body())) as Report | null; if (r) setRep(r); }} />
            {rep.problems.length > 0 && <ul className="small" style={{ margin: 0 }}>{rep.problems.map((p, i) => <li key={i} dir="auto">{p.message} ({p.rows})</li>)}</ul>}
            {rep.rows.filter((r) => r.status === 'skip').length > 0 && <ul className="small" data-testid="rate-skipped" style={{ margin: '6px 0 0' }}>{rep.rows.filter((r) => r.status === 'skip').slice(0, 50).map((r) => <li key={r.line} dir="auto">{t.rt_line} {r.line}: {r.messages.join(' ')}</li>)}</ul>}
            <div className="form-stack" style={{ maxInlineSize: 'none', marginBlockStart: 10 }}>
              {dataset === 'rates' ? (
                <div className="grid-2" style={{ gap: 8 }}>
                  <label className="field"><span>{t.rt_partner}</span><select className="input" name="partner" value={meta.partner_id} onChange={(e) => setMeta({ ...meta, partner_id: e.target.value })}>{partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
                  <label className="field"><span>{t.rt_name}</span><input className="input" name="sheet-name" value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} /></label>
                  <label className="field"><span>{t.rt_label}</span><input className="input" name="sheet-label" value={meta.label} onChange={(e) => setMeta({ ...meta, label: e.target.value })} /></label>
                  <label className="field"><span>{t.rt_kind}</span><select className="input" name="kind" value={meta.kind} onChange={(e) => setMeta({ ...meta, kind: e.target.value })}><option value="contract">{t.rt_contract}</option><option value="spot">{t.rt_spot}</option></select></label>
                  <label className="field"><span>{t.rt_valid_from}</span><input className="input" type="date" name="valid-from" value={meta.valid_from} onChange={(e) => setMeta({ ...meta, valid_from: e.target.value })} /></label>
                  <label className="field"><span>{t.rt_valid_to}</span><input className="input" type="date" name="valid-to" value={meta.valid_to} onChange={(e) => setMeta({ ...meta, valid_to: e.target.value })} /></label>
                </div>
              ) : (
                <label className="field"><span>{t.rt_attach}</span><select className="input" name="attach" value={attach} onChange={(e) => setAttach(e.target.value)}>{sheets.filter((s) => s.status === 'active').map((s) => <option key={s.id} value={s.id}>{s.partner}: {s.name} ({s.label})</option>)}</select></label>
              )}
              <div className="actions"><button className="button primary" data-testid="rate-import" disabled={busy || rep.ok + rep.warn === 0 || (rep.ports?.length ?? 0) > 0} onClick={async () => {
                const extra: Record<string, string> = dataset === 'rates' ? { meta: JSON.stringify({ partner_id: meta.partner_id, name: meta.name, label: meta.label, kind: meta.kind, ...(meta.valid_from ? { valid_from: meta.valid_from } : {}), ...(meta.valid_to ? { valid_to: meta.valid_to } : {}) }) } : { sheet_id: attach };
                const r = await call('/rates/import/commit', body(extra));
                if (r) { setMsg(fill(t.rt_done!, { n: r.rates ?? r.surcharges, s: r.skipped ?? 0 })); setRep(null); setPre(null); router.refresh(); }
              }}>{t.rt_importing}</button></div>
            </div>
          </div>
        )}
        {msg && <p role="status" data-testid="rate-message">{msg}</p>}
        {err && <p className="form-error" role="alert">{err}</p>}
      </div>
    </Card>
  );
}
