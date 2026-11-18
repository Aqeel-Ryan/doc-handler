'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import { displayName, filedText, isSpreadsheet, sizeLabel, SPREADSHEET_NOTE, typeLabel, type UnfiledFile } from './unfiled-view';

/**
 * One file forwarded to the WhatsApp chat and left for the web ("File it later on the web"): pick a shipment and
 * file it, the same path as the chat's list (POST whatsapp/unfiled/:id/file). The API's refusal is shown as it says
 * it. A spreadsheet is stored but can't be filed yet, so it has no File button.
 */
export function UnfiledRow({ f, shipments, tz }: { f: UnfiledFile; shipments: Array<{ id: string; reference: string }>; tz: string }) {
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [filed, setFiled] = useState<{ id: string; reference: string } | null>(null);
  const sheet = isSpreadsheet(f);
  const facts = [typeLabel(f), sizeLabel(f.size_bytes), `received ${fmtInZone(f.received_at, tz)}`].filter(Boolean).join(' · ');

  async function file() {
    const ship = shipments.find((s) => s.id === pick);
    if (!ship) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await apiFetch(`/whatsapp/unfiled/${f.id}/file`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shipment_id: ship.id }),
      });
      if (r.ok) setFiled(ship);
      else setErr(await errorText(r));
    } catch {
      setErr('No connection. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li>
      <span>
        <b>{displayName(f)}</b>
        {f.caption && <><br /><span className="small">“{f.caption}”</span></>}
        <br /><span className="small muted">{facts}</span>
        {sheet && <><br /><span className="small muted">{SPREADSHEET_NOTE}</span></>}
        {filed && <><br /><span role="status" className="small">{filedText(filed.reference)} <Link href={`/shipments/${filed.id}`}>Open shipment</Link></span></>}
        {err && <><br /><span role="alert" className="small">{err}</span></>}
      </span>
      {!sheet && !filed && (
        <span className="actions">
          <label className="visually-hidden" htmlFor={`file-${f.id}`}>Shipment for {displayName(f)}</label>
          <select id={`file-${f.id}`} className="input" style={{ inlineSize: 'auto' }} value={pick} disabled={busy} onChange={(e) => setPick(e.target.value)}>
            <option value="">Choose a shipment…</option>
            {shipments.map((s) => <option key={s.id} value={s.id}>{s.reference}</option>)}
          </select>
          <button type="button" className="button" disabled={!pick || busy} onClick={() => void file()}>File</button>
        </span>
      )}
    </li>
  );
}
