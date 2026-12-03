'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { parsePieceLines } from '@/lib/pieces';
import type { JobItem } from '@/lib/types';
import { T, useTr, useTrD, TD } from '@/components/T';
import { uiText } from '@/lib/tr';

const FIELDS: Array<{ key: keyof JobItem; label: string; type?: 'text' | 'number' | 'date' | 'email'; placeholder?: string }> = [
  { key: 'customer_name', label: uiText('Customer'), placeholder: uiText('Argus Middle East WLL') },
  { key: 'customer_email', label: uiText('Customer email'), type: 'email', placeholder: 'ops@customer.com' },
  { key: 'origin_country', label: uiText('Origin country (2 letters)'), placeholder: 'KR' },
  { key: 'origin_port', label: uiText('Origin port'), placeholder: uiText('Busan') },
  { key: 'destination_country', label: uiText('Destination country (2 letters)'), placeholder: 'QA' },
  { key: 'destination_port', label: uiText('Final destination'), placeholder: uiText('Hamad') },
  { key: 'discharge_port', label: uiText('Sea discharge port (empty: the destination)'), placeholder: uiText('Hamad') },
  { key: 'customs_entry_point', label: uiText('Customs entry point: port or border post (empty: the destination)'), placeholder: uiText('Abu Samra') },
  { key: 'commodity', label: uiText('Cargo'), placeholder: uiText('Auto parts') },
  { key: 'container_type', label: uiText('Container or truck type'), placeholder: '40HC' },
  { key: 'container_count', label: uiText('Containers (or trucks)'), type: 'number' },
  { key: 'pallet_count', label: uiText('Pallets'), type: 'number' },
  { key: 'weight_kg', label: uiText('Weight (kg)'), type: 'number' },
  { key: 'volume_cbm', label: uiText('Volume (cbm)'), type: 'number' },
  { key: 'incoterm', label: uiText('Incoterm'), placeholder: 'FOB' },
  { key: 'ready_date', label: uiText('Cargo ready'), type: 'date' },
  { key: 'required_by', label: uiText('Needed by'), type: 'date' },
];

const pieceLines = (p?: JobItem['pieces']) => (p ?? []).map((x) => `${x.qty} x ${x.length_cm} x ${x.width_cm} x ${x.height_cm} cm${x.weight_kg ? `, ${x.weight_kg} kg each` : ''}`).join('\n');

/** New enquiry, or edit of the details of a job (the same fields the email reader fills in). */
export function JobForm({ job, endpoint = '/jobs' }: { job?: JobItem; /** where a NEW job is posted: Sales' enquiry by default, or another module's entry point */ endpoint?: string }) {
  const tr = useTr();
  const trd = useTrD();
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
      const r = await apiFetch(job ? `/jobs/${job.id}` : endpoint, { method: job ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      const saved = await r.json();
      router.push(`/jobs/${saved.id}`);
      router.refresh();
    }}>
      <div className="grid-2">
        <label className="field"><span><T>Direction</T></span>
          <select className="input" value={direction} onChange={(e) => setDirection(e.target.value as 'import')}>
            <option value="import"><T>Import</T></option><option value="export"><T>Export</T></option><option value="transit"><T>Transit</T></option>
          </select></label>
        <label className="field"><span><T>Load</T></span>
          <select className="input" value={mode} onChange={(e) => setMode(e.target.value as 'LCL')}><option value="LCL"><T>LCL (part container)</T></option><option value="FCL"><T>FCL (full container)</T></option><option value="AIR"><T>AIR (air freight)</T></option><option value="FTL"><T>FTL (road, full truck)</T></option><option value="LTL"><T>LTL (road, part load)</T></option></select></label>
      </div>
      <div className="grid-2">
        {FIELDS.map((fld) => (
          <label className="field" key={fld.key}><span><TD>{fld.label}</TD></span>
            <input className="input" name={fld.key} type={fld.type ?? 'text'} step={fld.type === 'number' ? 'any' : undefined} placeholder={fld.placeholder ? trd(fld.placeholder) : undefined} defaultValue={(job?.[fld.key] as string | number | null | undefined) ?? ''} /></label>
        ))}
      </div>
      <label className="field"><span><T>Pieces (air: one line per size, length x width x height in cm)</T></span>
        <textarea className="input" name="pieces" rows={3} placeholder={tr('3 x 120 x 80 x 100 cm, 150 kg each')} defaultValue={pieceLines(job?.pieces)} /></label>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div><button className="button primary" type="submit" disabled={busy}>{busy ? tr('Saving…') : job ? tr('Save details') : tr('Create the job')}</button></div>
    </form>
  );
}
