'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T, useTr } from '@/components/T';

export interface TariffLineData { id: string; port: string; mode: 'FCL' | 'LCL' | null; container_type: string | null; label: string; basis: string; currency: string; amount: number; notes: string | null }
const BASIS: Record<string, string> = { per_container: 'per container', per_cbm: 'per cbm (W/M)', per_bl: 'per B/L', per_shipment: 'per shipment' };

export function TariffEditor({ lines }: { lines: TariffLineData[] }) {
  const tr = useTr();
  const router = useRouter();
  const [f, setF] = useState({ port: '', mode: '', container_type: '', label: '', basis: 'per_container', currency: 'QAR', amount: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  async function call(path: string, method: string, body?: unknown) {
    setBusy(true); setErr(null);
    const r = await apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    setBusy(false);
    if (!r.ok) { setErr(await errorText(r)); return null; }
    router.refresh();
    return r.json().catch(() => ({}));
  }
  return (
    <div className="stack">
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div className="table-wrap"><table>
        <thead><tr><th><T>Port</T></th><th><T>Mode</T></th><th><T>Container</T></th><th><T>Charge</T></th><th><T>Amount</T></th><th><span className="visually-hidden"><T>Remove</T></span></th></tr></thead>
        <tbody>
          {lines.length === 0 && <tr><td colSpan={6} className="muted"><T>No lines yet.</T></td></tr>}
          {lines.map((l) => (
            <tr key={l.id}>
              <td><b>{l.port}</b></td><td>{l.mode ?? tr('any')}</td><td>{l.container_type ?? tr('any')}</td><td>{l.label}</td>
              <td>{l.currency} {l.amount.toLocaleString('en-US')} {BASIS[l.basis]}</td>
              <td className="action-col"><button className="button" disabled={busy} onClick={() => call(`/destination-tariff/${l.id}`, 'DELETE')}><T>Remove</T></button></td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <div className="grid-2">
        <label className="field"><span><T>Port</T></span><input className="input" value={f.port} onChange={(e) => setF({ ...f, port: e.target.value })} placeholder={tr('Hamad')} /></label>
        <label className="field"><span><T>Charge</T></span><input className="input" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder={tr('THC')} /></label>
        <label className="field"><span><T>Mode</T></span><select className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value=""><T>any</T></option><option value="FCL"><T>FCL</T></option><option value="LCL"><T>LCL</T></option></select></label>
        <label className="field"><span><T>Container (blank = any)</T></span><input className="input" value={f.container_type} onChange={(e) => setF({ ...f, container_type: e.target.value })} placeholder={tr('40HC')} /></label>
        <label className="field"><span><T>Basis</T></span><select className="input" value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })}>{Object.entries(BASIS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="field"><span><T>Currency</T></span><input className="input" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></label>
        <label className="field"><span><T>Amount</T></span><input className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
      </div>
      <div className="actions">
        <button className="button primary" disabled={busy || !f.port.trim() || !f.label.trim() || !Number(f.amount)} onClick={async () => { const ok = await call('/destination-tariff', 'POST', { port: f.port, mode: f.mode || null, container_type: f.container_type || null, label: f.label, basis: f.basis, currency: f.currency, amount: Number(f.amount) }); if (ok) setF({ ...f, label: '', amount: '' }); }}><T>Add or update the line</T></button>
      </div>
      <label className="field"><span><T>Or upload a CSV (port, mode, container, charge, basis, currency, amount)</T></span>
        <input className="input" type="file" accept=".csv,text/csv" disabled={busy} onChange={async (e) => {
          const file = e.target.files?.[0]; if (!file) return;
          const r = await call('/destination-tariff/import', 'POST', { csv: await file.text() }) as { saved?: number; problems?: Array<{ line: number; message: string }> } | null;
          e.target.value = '';
          if (r) setCsv(`Saved ${r.saved ?? 0} line(s).${r.problems?.length ? ` Skipped: ${r.problems.map((p) => `line ${p.line}: ${p.message}`).join('; ')}` : ''}`);
        }} />
      </label>
      {csv && <p className="notice" role="status" style={{ margin: 0 }}>{csv}</p>}
    </div>
  );
}
