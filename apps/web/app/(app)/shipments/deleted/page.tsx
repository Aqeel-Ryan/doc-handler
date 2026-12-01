import { api, me as getMe, getTr } from '@/lib/api';
import { ShipmentListTabs } from '@/components/features/shipment/ShipmentListTabs';
import { fmtDay } from '@/lib/format';
import { RestoreButton } from '@/components/features/shipment/RestoreButton';
import { Card, EmptyState } from '@/components/ui';
import { T } from '@/components/T';

interface Deleted { id: string; reference: string; deleted_at: string; deleted_by_name: string; reason: string; documents: number; removed_on: string; can_restore: boolean }

/** Recently deleted: kept 30 days, then removed. Owners and Managers see all of it; everyone else sees what they deleted. */
export default async function RecentlyDeleted() {
  const tr = await getTr();
  const [rows, me] = await Promise.all([api<Deleted[]>('/shipments-deleted'), getMe()]);
  const tz = me?.user?.timezone ?? 'Asia/Qatar';
  const seesAll = me?.user?.role === 'owner' || me?.user?.role === 'manager';
  const seesAllShipments = !me?.user || me.user.shipment_scope === 'all';
  return (
    <>
      <div className="page-head"><h1><T>Recently deleted</T></h1></div>
      <ShipmentListTabs current="deleted" seesAll={seesAllShipments} />
      <p className="secondary"><T>Deleted shipments stay here for 30 days, then they are removed for good.</T> {seesAll ? tr('You see every deleted shipment.') : tr('You see the shipments you deleted.')} <T>Deleting overrides the retention period.</T></p>
      {rows.length === 0 ? (
        <Card><EmptyState title={tr('Nothing was deleted in the last 30 days.')} icon="trash" /></Card>
      ) : (
        <div className="panel table-wrap">
          <table className="stack-table">
            <thead><tr><th><T>Shipment</T></th><th><T>Deleted</T></th><th><T>Reason</T></th><th><T>Removed for good</T></th><th className="action-col"><span className="visually-hidden"><T>Action</T></span></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><b className="mono">{r.reference}</b><div className="small muted">{r.documents} <T>document</T>{r.documents === 1 ? '' : 's'}</div></td>
                  <td>{fmtDay(r.deleted_at, tz)}<div className="small muted"><T>by</T> {r.deleted_by_name}</div></td>
                  <td>{r.reason}</td>
                  <td className="small nowrap">{fmtDay(r.removed_on, tz)}</td>
                  <td className="action-col">{r.can_restore ? <RestoreButton id={r.id} reference={r.reference} /> : <span className="small muted"><T>Only the person who deleted it or someone senior can restore it</T></span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
