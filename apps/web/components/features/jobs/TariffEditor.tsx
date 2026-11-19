'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';

export interface TariffLineData { id: string; port: string; mode: 'FCL' | 'LCL' | null; container_type: string | null; label: string; basis: string; currency: string; amount: number; notes: string | null }
const BASIS: Record<string, string> = { per_container: 'per container', per_cbm: 'per cbm (W/M)', per_bl: 'per B/L', per_shipment: 'per shipment' };

export function TariffEditor({ lines }: { lines: TariffLineData[] }) {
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
        <thead><tr><th>Port</th><th>Mode</th><th>Container</th><th>Charge</th><th>Amount</th><th><span className="visually-hidden">Remove</span></th></tr></thead>
        <tbody>
          {lines.length === 0 && <tr><td colSpan={6} className="muted">No lines yet.</td></tr>}
          {lines.map((l) => (
            <tr key={l.id}>
              <td><b>{l.port}</b></td><td>{l.mode ?? 'any'}</td><td>{l.container_type ?? 'any'}</td><td>{l.label}</td>
              <td>{l.currency} {l.amount.toLocaleString('en-US')} {BASIS[l.basis]}</td>
              <td className="action-col"><button className="button" disabled={busy} onClick={() => call(`/destination-tariff/${l.id}`, 'DELETE')}>Remove</button></td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <div className="grid-2">
        <label className="field"><span>Port</span><input className="input" value={f.port} onChange={(e) => setF({ ...f, port: e.target.value })} placeholder="Hamad" /></label>
        <label className="field"><span>Charge</span><input className="input" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="THC" /></label>
        <label className="field"><span>Mode</span><select className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value="">any</option><option value="FCL">FCL</option><option value="LCL">LCL</option></select></label>
        <label className="field"><span>Container (blank = any)</span><input className="input" value={f.container_type} onChange={(e) => setF({ ...f, container_type: e.target.value })} placeholder="40HC" /></label>
        <label className="field"><span>Basis</span><select className="input" value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })}>{Object.entries(BASIS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="field"><span>Currency</span><input className="input" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></label>
        <label className="field"><span>Amount</span><input className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
      </div>
      <div className="actions">
        <button className="button primary" disabled={busy || !f.port.trim() || !f.label.trim() || !Number(f.amount)} onClick={async () => { const ok = await call('/destination-tariff', 'POST', { port: f.port, mode: f.mode || null, container_type: f.container_type || null, label: f.label, basis: f.basis, currency: f.currency, amount: Number(f.amount) }); if (ok) setF({ ...f, label: '', amount: '' }); }}>Add or update the line</button>
      </div>
      <label className="field"><span>Or upload a CSV (port, mode, container, charge, basis, currency, amount)</span>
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
