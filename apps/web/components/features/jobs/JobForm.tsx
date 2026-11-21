'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { parsePieceLines } from '@/lib/pieces';
import type { JobItem } from '@/lib/types';

const FIELDS: Array<{ key: keyof JobItem; label: string; type?: 'text' | 'number' | 'date' | 'email'; placeholder?: string }> = [
  { key: 'customer_name', label: 'Customer', placeholder: 'Argus Middle East WLL' },
  { key: 'customer_email', label: 'Customer email', type: 'email', placeholder: 'ops@customer.com' },
  { key: 'origin_country', label: 'Origin country (2 letters)', placeholder: 'KR' },
  { key: 'origin_port', label: 'Origin port', placeholder: 'Busan' },
  { key: 'destination_country', label: 'Destination country (2 letters)', placeholder: 'QA' },
  { key: 'destination_port', label: 'Destination port', placeholder: 'Hamad' },
  { key: 'commodity', label: 'Cargo', placeholder: 'Auto parts' },
  { key: 'container_type', label: 'Container or truck type', placeholder: '40HC' },
  { key: 'container_count', label: 'Containers (or trucks)', type: 'number' },
  { key: 'pallet_count', label: 'Pallets', type: 'number' },
  { key: 'weight_kg', label: 'Weight (kg)', type: 'number' },
  { key: 'volume_cbm', label: 'Volume (cbm)', type: 'number' },
  { key: 'incoterm', label: 'Incoterm', placeholder: 'FOB' },
  { key: 'ready_date', label: 'Cargo ready', type: 'date' },
  { key: 'required_by', label: 'Needed by', type: 'date' },
];

const pieceLines = (p?: JobItem['pieces']) => (p ?? []).map((x) => `${x.qty} x ${x.length_cm} x ${x.width_cm} x ${x.height_cm} cm${x.weight_kg ? `, ${x.weight_kg} kg each` : ''}`).join('\n');

/** New enquiry, or edit of the details of a job (the same fields the email reader fills in). */
export function JobForm({ job }: { job?: JobItem }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [direction, setDirection] = useState(job?.direction ?? 'import');
  const [mode, setMode] = useState(job?.mode ?? 'LCL');
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const body: Record<string, unknown> = { direction, mode };
      for (const fld of FIELDS) {
        const v = String(f.get(fld.key) ?? '').trim();
        body[fld.key] = v === '' ? null : fld.type === 'number' ? Number(v) : v;
      }
      const pcs = parsePieceLines(String(f.get('pieces') ?? ''));
      if (pcs === null) return setErr('Each piece line looks like “3 x 120 x 80 x 100 cm” or “3 x 120 x 80 x 100 cm, 150 kg each”.');
      body.pieces = pcs.length ? pcs : null;
      setBusy(true);
      setErr(null);
      const r = await apiFetch(job ? `/jobs/${job.id}` : '/jobs', { method: job ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      const saved = await r.json();
      router.push(`/jobs/${saved.id}`);
      router.refresh();
    }}>
      <div className="grid-2">
        <label className="field"><span>Direction</span>
          <select className="input" value={direction} onChange={(e) => setDirection(e.target.value as 'import')}>
            <option value="import">Import</option><option value="export">Export</option><option value="transit">Transit</option>
          </select></label>
        <label className="field"><span>Load</span>
          <select className="input" value={mode} onChange={(e) => setMode(e.target.value as 'LCL')}><option value="LCL">LCL (part container)</option><option value="FCL">FCL (full container)</option><option value="AIR">AIR (air freight)</option><option value="FTL">FTL (road, full truck)</option><option value="LTL">LTL (road, part load)</option></select></label>
      </div>
      <div className="grid-2">
        {FIELDS.map((fld) => (
          <label className="field" key={fld.key}><span>{fld.label}</span>
            <input className="input" name={fld.key} type={fld.type ?? 'text'} step={fld.type === 'number' ? 'any' : undefined} placeholder={fld.placeholder} defaultValue={(job?.[fld.key] as string | number | null | undefined) ?? ''} /></label>
        ))}
      </div>
      <label className="field"><span>Pieces (air: one line per size, length x width x height in cm)</span>
        <textarea className="input" name="pieces" rows={3} placeholder="3 x 120 x 80 x 100 cm, 150 kg each" defaultValue={pieceLines(job?.pieces)} /></label>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div><button className="button primary" type="submit" disabled={busy}>{busy ? 'Saving…' : job ? 'Save details' : 'Create the job'}</button></div>
    </form>
  );
}
