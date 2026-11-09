import { api, me as getMe } from '@/lib/api';
import { ShipmentListTabs } from '@/components/features/shipment/ShipmentListTabs';
import { fmtDay } from '@/lib/format';
import { RestoreButton } from '@/components/features/shipment/RestoreButton';
import { Card, EmptyState } from '@/components/ui';

interface Deleted { id: string; reference: string; deleted_at: string; deleted_by_name: string; reason: string; documents: number; removed_on: string; can_restore: boolean }

/** Recently deleted: kept 30 days, then removed. Owners and Managers see all of it; everyone else sees what they deleted. */
export default async function RecentlyDeleted() {
  const [rows, me] = await Promise.all([api<Deleted[]>('/shipments-deleted'), getMe()]);
  const tz = me?.user?.timezone ?? 'Asia/Qatar';
  const seesAll = me?.user?.role === 'owner' || me?.user?.role === 'manager';
  const seesAllShipments = !me?.user || me.user.shipment_scope === 'all';
  return (
    <>
      <div className="page-head"><h1>Recently deleted</h1></div>
      <ShipmentListTabs current="deleted" seesAll={seesAllShipments} />
      <p className="secondary">Deleted shipments stay here for 30 days, then they are removed for good. {seesAll ? 'You see every deleted shipment.' : 'You see the shipments you deleted.'} Deleting overrides the retention period.</p>
      {rows.length === 0 ? (
        <Card><EmptyState title="Nothing was deleted in the last 30 days." icon="trash" /></Card>
      ) : (
        <div className="panel table-wrap">
          <table className="stack-table">
            <thead><tr><th>Shipment</th><th>Deleted</th><th>Reason</th><th>Removed for good</th><th className="action-col"><span className="visually-hidden">Action</span></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><b className="mono">{r.reference}</b><div className="small muted">{r.documents} document{r.documents === 1 ? '' : 's'}</div></td>
                  <td>{fmtDay(r.deleted_at, tz)}<div className="small muted">by {r.deleted_by_name}</div></td>
                  <td>{r.reason}</td>
                  <td className="small nowrap">{fmtDay(r.removed_on, tz)}</td>
                  <td className="action-col">{r.can_restore ? <RestoreButton id={r.id} reference={r.reference} /> : <span className="small muted">Only the person who deleted it or someone senior can restore it</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
