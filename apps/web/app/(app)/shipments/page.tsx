import Link from 'next/link';
import { api, me as getMe, t } from '@/lib/api';
import { ShipmentTable, type ShipmentRow } from '@/components/features/shipment/ShipmentTable';
import { ButtonLink, Card, EmptyState, SearchInput } from '@/components/ui';

/** All shipments the user can see, with search. Search replaces the old list of open files in the rail. */
export default async function ShipmentsPage({ searchParams }: { searchParams: Promise<{ archived?: string; q?: string; unassigned?: string }> }) {
  const { archived, q, unassigned } = await searchParams;
  const showArchived = archived === '1';
  const d = await t();
  const me = await getMe();
  const can = (p: string) => !!me?.permissions.includes(p);
  const seesAll = !me?.user || me.user.shipment_scope === 'all';
  const onlyUnassigned = unassigned === '1' && seesAll;
  const params = new URLSearchParams();
  if (showArchived) params.set('archived', '1');
  if (q) params.set('q', q);
  if (onlyUnassigned) params.set('unassigned', '1');
  const [rows, team] = await Promise.all([
    api<ShipmentRow[]>(`/shipments${params.size ? `?${params}` : ''}`),
    can('team.manage') ? api<Array<{ id: string; display_name: string; email: string }>>('/team/people') : Promise.resolve(null),
  ]);
  const link = (change: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(change)) if (v === null) p.delete(k); else p.set(k, v);
    return `/shipments${p.size ? `?${p}` : ''}`;
  };
  const hidden: Record<string, string> = {};
  if (showArchived) hidden.archived = '1';
  if (onlyUnassigned) hidden.unassigned = '1';

  return (
    <>
      <div className="page-head">
        <h1>{showArchived ? 'Archived shipments' : onlyUnassigned ? 'Unassigned shipments' : 'All shipments'}</h1>
        {can('shipment.create') && <ButtonLink variant="primary" icon="plus" href="/shipments/new">New shipment</ButtonLink>}
      </div>
      <div className="actions toolbar" style={{ marginBlockEnd: 16 }}>
        <SearchInput defaultValue={q ?? ''} placeholder="Find a shipment, customer, B/L or container" hidden={hidden} />
        <Link className="task-link" href={link({ archived: showArchived ? null : '1' })}>{showArchived ? d.showActive : d.showArchived}</Link>
        {seesAll && <Link className="task-link" href={link({ unassigned: onlyUnassigned ? null : '1' })}>{onlyUnassigned ? 'Show everyone’s' : 'Unassigned'}</Link>}
        <Link className="task-link" href="/shipments/deleted">Recently deleted</Link>
        {can('data.export') && <a className="task-link" href="/api/proxy/export/shipments.csv" download>Export (CSV)</a>}
      </div>
      {q && <p className="secondary">{rows.length} result{rows.length === 1 ? '' : 's'} for “{q}”. <Link href={link({ q: null })}>Clear search</Link></p>}
      {rows.length === 0
        ? <Card><EmptyState title={q ? 'No shipment matches that search.' : onlyUnassigned ? 'Every shipment has someone on it.' : 'No shipments yet.'} icon="box" /></Card>
        : <ShipmentTable rows={rows} d={d} canMenu={{ archive: can('shipment.archive'), del: can('shipment.delete') }} team={team} />}
    </>
  );
}
