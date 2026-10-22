'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import type { Dict } from '@/lib/i18n';
import { DeleteEmptyShipment } from '@/components/features/shipment/DeleteEmptyShipment';
import { StatusPill } from '@/components/ui';

export interface ShipmentRow { id: string; reference: string; booking_no: string | null; bl_no: string | null; direction: string | null; mode: string | null; origin_country: string | null; destination_country: string | null; documents: number; open_findings: number; next_deadline: string | null; archived_at: string | null; party: string | null }

/** All shipments table. The Owner can tick shipments and "Assign to…" one person. */
export function ShipmentTable({ rows, d, canDelete, team }: { rows: ShipmentRow[]; d: Dict; canDelete: boolean; team: Array<{ id: string; display_name: string; email: string }> | null }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [person, setPerson] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <>
      {team && (
        <div className="actions" style={{ marginBlockEnd: 12 }}>
          <label className="visually-hidden" htmlFor="assign-to">Assign to</label>
          <select id="assign-to" className="input" style={{ inlineSize: 'auto' }} value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">Assign to…</option>
            {team.map((u) => <option key={u.id} value={u.id}>{u.display_name} · {u.email}</option>)}
          </select>
          <button className="button" type="button" disabled={!person || !picked.size} onClick={async () => {
            const r = await apiFetch('/shipments/assign', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shipment_ids: [...picked], user_id: person }) });
            setMsg(r.ok ? `Added to ${(await r.json()).added} shipment(s).` : await errorText(r));
            setPicked(new Set());
            router.refresh();
          }}>Assign {picked.size || ''} selected</button>
          {msg && <span role="status" className="secondary">{msg}</span>}
        </div>
      )}
      <div className="panel table-wrap">
        <table>
          <thead><tr>{team && <th><span className="visually-hidden">Select</span></th>}<th>Shipment</th><th>Customer</th><th>Booking / B/L</th><th>Status</th><th>Next deadline</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                {team && <td><input type="checkbox" aria-label={`Select ${r.reference}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} style={{ inlineSize: 22, blockSize: 22 }} /></td>}
                <td><Link className="row-link" href={`/shipments/${r.id}`}>{r.reference}</Link><div className="small muted">{[r.origin_country && r.destination_country ? `${r.origin_country} to ${r.destination_country}` : null, r.direction, r.mode].filter(Boolean).join(' · ')}</div></td>
                <td>{r.party ?? <span className="muted">—</span>}</td>
                <td className="mono">{r.booking_no ?? '—'}<br />{r.bl_no ?? ''}</td>
                <td>
                  {r.open_findings
                    ? <StatusPill tone="need">{r.open_findings} open problem{r.open_findings === 1 ? '' : 's'}</StatusPill>
                    : r.documents ? <StatusPill tone="ok">No open problems</StatusPill> : <StatusPill tone="neutral">No documents yet</StatusPill>}
                </td>
                <td className="small">{r.next_deadline ? fmtInZone(r.next_deadline) : '—'}</td>
                <td style={{ textAlign: 'end' }}>{canDelete && r.documents === 0 && r.open_findings === 0 && <DeleteEmptyShipment id={r.id} reference={r.reference} d={d} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
