'use client';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import { T, useTr } from '@/components/T';

export function UnmatchedRow({ m, shipments }: { m: { provider_id: string; subject: string; from: string | null; date: string | null; attachments: number }; shipments: Array<{ id: string; reference: string }> }) {
  const tr = useTr();
  const [pick, setPick] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <li>
      <span><b>{m.subject || tr('(no subject)')}</b><br /><span className="small muted">{m.from} · {m.date ? fmtInZone(m.date) : ''} · {m.attachments} <T>attachment</T>{m.attachments === 1 ? '' : 's'}</span>
        {msg && <><br /><span role="status" className="small">{msg}</span></>}</span>
      <span className="actions">
        <label className="visually-hidden" htmlFor={`ship-${m.provider_id}`}><T>Shipment</T></label>
        <select id={`ship-${m.provider_id}`} className="input" style={{ inlineSize: 'auto' }} value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value=""><T>Choose a shipment…</T></option>
          {shipments.map((s) => <option key={s.id} value={s.id}>{s.reference}</option>)}
        </select>
        <button className="button" disabled={!pick} onClick={async () => {
          const r = await apiFetch('/mail/unmatched/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider_id: m.provider_id, shipment_id: pick }) });
          setMsg(r.ok ? 'Linked.' : await errorText(r));
        }}><T>Link</T></button>
      </span>
    </li>
  );
}
