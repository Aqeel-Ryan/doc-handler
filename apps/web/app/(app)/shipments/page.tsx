import Link from 'next/link';
import { api, requireDepartmentFor, t, getTr } from '@/lib/api';
import { ShipmentTable, type ShipmentRow } from '@/components/features/shipment/ShipmentTable';
import { ShipmentListTabs } from '@/components/features/shipment/ShipmentListTabs';
import { ButtonLink, Card, EmptyState, SearchInput } from '@/components/ui';
import { T } from '@/components/T';

/** All shipments the user can see, with search. Search replaces the old list of open files in the rail. */
export default async function ShipmentsPage({ searchParams }: { searchParams: Promise<{ archived?: string; q?: string; unassigned?: string }> }) {
  const tr = await getTr();
  const { archived, q, unassigned } = await searchParams;
  const showArchived = archived === '1';
  const d = await t();
  const me = await requireDepartmentFor('files');
  const can = (p: string) => !!me?.permissions.includes(p);
  const seesAll = !me?.user || me.user.shipment_scope === 'all';
  const onlyUnassigned = !showArchived && unassigned === '1' && seesAll;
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
        <h1>{showArchived ? tr('Archived shipments') : onlyUnassigned ? tr('Unassigned shipments') : tr('All shipments')}</h1>
        {can('shipment.create') && <ButtonLink variant="primary" icon="plus" href="/shipments/new" style={{ marginInlineStart: 'auto' }}><T>New shipment</T></ButtonLink>}
      </div>
      <ShipmentListTabs current={showArchived ? 'archived' : onlyUnassigned ? 'unassigned' : 'active'} seesAll={seesAll} q={q} />
      <div className="actions toolbar" style={{ marginBlockEnd: 16 }}>
        <SearchInput defaultValue={q ?? ''} placeholder={tr('Find a shipment, customer, B/L or container')} hidden={hidden} />
        {can('data.export') && <a className="button" href="/api/proxy/export/shipments.csv" download><T>Export (CSV)</T></a>}
      </div>
      {q && <p className="secondary">{rows.length} <T>result</T>{rows.length === 1 ? '' : 's'} <T>for “</T>{q}”. <Link href={link({ q: null })}><T>Clear search</T></Link></p>}
      {rows.length === 0
        ? <Card><EmptyState title={q ? tr('No shipment matches that search.') : onlyUnassigned ? tr('Every shipment has someone on it.') : tr('No shipments yet.')} icon="box" /></Card>
        : <ShipmentTable rows={rows} d={d} canMenu={{ archive: can('shipment.archive'), del: can('shipment.delete') }} team={team} />}
    </>
  );
}
