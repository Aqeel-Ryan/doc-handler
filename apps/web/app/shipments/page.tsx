import Link from 'next/link';
import { api, t } from '@/lib/api';
import { fmtInZone } from '@/lib/format';
import { DeleteEmptyShipment } from '@/components/DeleteEmptyShipment';
import { NewShipment } from '@/components/NewShipment';

interface Row { id: string; reference: string; booking_no: string | null; bl_no: string | null; direction: string | null; mode: string | null; origin_country: string | null; destination_country: string | null; documents: number; open_findings: number; next_deadline: string | null; archived_at: string | null }

export default async function ShipmentsPage({ searchParams }: { searchParams: Promise<{ archived?: string; new?: string }> }) {
  const { archived, new: isNew } = await searchParams;
  const showArchived = archived === '1';
  const d = await t();
  const rows = await api<Row[]>(`/shipments${showArchived ? '?archived=1' : ''}`);
  return (
    <>
      <div className="page-head">
        <h1>{d.shipments}{showArchived ? ` · ${d.archive}` : ''}</h1>
        <NewShipment d={d} autoFocus={isNew === '1'} />
        <Link className="small" href={showArchived ? '/shipments' : '/shipments?archived=1'} style={{ marginInlineStart: 'auto' }}>
          {showArchived ? d.showActive : d.showArchived}
        </Link>
      </div>
      <div className="panel">
        <table>
          <thead><tr><th>{d.reference}</th><th>Booking / B/L</th><th>Lane</th><th>{d.documents}</th><th>{d.findings}</th><th>Next deadline</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/shipments/${r.id}`}><b>{r.reference}</b></Link></td>
                <td className="mono">{r.booking_no ?? '—'}<br />{r.bl_no ?? ''}</td>
                <td>{r.origin_country ?? '?'} → {r.destination_country ?? '?'} <span className="muted small">{r.direction ?? ''} {r.mode ?? ''}</span></td>
                <td>{r.documents}</td>
                <td>{r.open_findings ? <span className="pill blocking">{r.open_findings} open</span> : <span className="pill ok">clear</span>}</td>
                <td className="mono small">{r.next_deadline ? fmtInZone(r.next_deadline) : '—'}</td>
                <td style={{ textAlign: 'end' }}>{r.documents === 0 && r.open_findings === 0 && <DeleteEmptyShipment id={r.id} reference={r.reference} d={d} />}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={7} className="empty">No shipments yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
