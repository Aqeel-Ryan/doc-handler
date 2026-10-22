'use client';
import { apiFetch } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fmtInZone } from '@/lib/format';
import { fill, type Dict } from '@/lib/i18n';
import type { ShipmentFile } from '@/lib/types';

type S = ShipmentFile['shipment'] & { archived_at?: string | null };

/** Edit / archive / delete for one shipment. Delete is offered only while the shipment is empty. */
export function ShipmentActions({ s, empty, d }: { s: S; empty: boolean; d: Dict }) {
  const router = useRouter();
  const [mode, setMode] = useState<'idle' | 'edit' | 'confirm-archive' | 'confirm-delete'>('idle');
  const [form, setForm] = useState({
    reference: s.reference, direction: s.direction ?? '', mode: s.mode ?? '', origin_country: s.origin_country ?? '',
    destination_country: s.destination_country ?? '', booking_no: s.booking_no ?? '', bl_no: s.bl_no ?? '', is_retrospective: s.is_retrospective,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function call(method: string, path: string, body?: unknown) {
    setBusy(true);
    setErr(null);
    const r = await apiFetch(`/shipments/${s.id}${path}`, {
      method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
    });
    setBusy(false);
    if (!r.ok) {
      const b = await r.json().catch(() => null);
      setErr(b?.message ?? `HTTP ${r.status}`);
      return false;
    }
    return true;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const nul = (v: string) => (v.trim() ? v.trim() : null);
    const ok = await call('PATCH', '', {
      reference: form.reference.trim(), direction: nul(form.direction), mode: nul(form.mode),
      origin_country: nul(form.origin_country.toUpperCase()), destination_country: nul(form.destination_country.toUpperCase()),
      booking_no: nul(form.booking_no), bl_no: nul(form.bl_no), is_retrospective: form.is_retrospective,
    });
    if (ok) { setMode('idle'); router.refresh(); }
  }
  async function archive(archived: boolean) {
    if (await call('POST', '/archive', { archived })) { setMode('idle'); router.refresh(); }
  }
  async function remove() {
    if (await call('DELETE', '')) { router.push('/shipments'); router.refresh(); }
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm({ ...form, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });

  return (
    <div className="sactions">
      {s.archived_at && <span className="pill">{fill(d.archivedOn, { at: fmtInZone(s.archived_at) })}</span>}
      {mode === 'idle' && (
        <>
          <button className="btn small" onClick={() => setMode('edit')}>{d.editShipment}</button>
          {s.archived_at
            ? <button className="btn small" disabled={busy} onClick={() => archive(false)}>{d.restore}</button>
            : <button className="btn small" onClick={() => setMode('confirm-archive')}>{d.archive}</button>}
          {empty && <button className="btn small danger" onClick={() => setMode('confirm-delete')}>{d.delete_}</button>}
        </>
      )}
      {mode === 'confirm-archive' && (
        <span className="confirm">
          {fill(d.confirmArchive, { ref: s.reference })}
          <button className="btn small primary" disabled={busy} onClick={() => archive(true)}>{d.yes}</button>
          <button className="btn small" onClick={() => setMode('idle')}>{d.no}</button>
        </span>
      )}
      {mode === 'confirm-delete' && (
        <span className="confirm">
          {fill(d.confirmDelete, { ref: s.reference })}
          <button className="btn small danger" disabled={busy} onClick={remove}>{d.yes}</button>
          <button className="btn small" onClick={() => setMode('idle')}>{d.no}</button>
        </span>
      )}
      {mode === 'edit' && (
        <form className="sedit" onSubmit={save}>
          <label>{d.reference}<input value={form.reference} onChange={set('reference')} required maxLength={64} /></label>
          <label>{d.direction}
            <select value={form.direction} onChange={set('direction')}>
              <option value="">{d.none}</option><option value="import">import</option><option value="export">export</option><option value="transit">transit</option>
            </select>
          </label>
          <label>{d.mode}
            <select value={form.mode} onChange={set('mode')}>
              <option value="">{d.none}</option><option value="FCL">FCL</option><option value="LCL">LCL</option>
            </select>
          </label>
          <label>{d.origin}<input value={form.origin_country} onChange={set('origin_country')} placeholder="AE" title="Two-letter ISO code, e.g. AE, QA, IN" className="mono" /></label>
          <label>{d.destination}<input value={form.destination_country} onChange={set('destination_country')} placeholder="QA" title="Two-letter ISO code, e.g. AE, QA, IN" className="mono" /></label>
          <label>{d.bookingNo}<input value={form.booking_no} onChange={set('booking_no')} className="mono" /></label>
          <label>{d.blNo}<input value={form.bl_no} onChange={set('bl_no')} className="mono" /></label>
          <label className="check"><input type="checkbox" checked={form.is_retrospective} onChange={set('is_retrospective')} />{d.retrospective}</label>
          <div className="actions">
            <button className="btn small primary" type="submit" disabled={busy}>{d.save}</button>
            <button className="btn small" type="button" onClick={() => { setMode('idle'); setErr(null); }}>{d.cancel}</button>
          </div>
        </form>
      )}
      {err && <div className="notice">{err}</div>}
    </div>
  );
}
