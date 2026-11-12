import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import type { HaulierData } from '@/lib/types';
import { HaulierUpload } from '@/components/features/jobs/Hauliers';
import { Card, EmptyState } from '@/components/ui';

/** The trucking companies the company uses, and where each collects and delivers. Transport uses it to decide who to ask for a price. */
export default async function HauliersPage() {
  const me = await getMe();
  if (!me?.permissions.includes('partner.manage') || !me.departments.includes('transport')) notFound();
  const list = await api<HaulierData[]>('/hauliers');
  return (
    <>
      <div className="page-head"><h1>Hauliers</h1></div>
      <div className="stack">
        <Card className="card-pad"><h2 className="card-title" style={{ marginBlockEnd: 8 }}>Upload your hauliers</h2><p className="secondary" style={{ marginBlockStart: 0 }}>When a job reaches Transport and the delivery address is known, MARSA drafts a price request to every haulier that serves the port and the area.</p><HaulierUpload /></Card>
        <Card>
          <div className="card-pad" style={{ paddingBlockEnd: 0 }}><h2 className="card-title">{list.length} haulier{list.length === 1 ? '' : 's'}</h2></div>
          {list.length === 0 ? <EmptyState title="No hauliers yet." icon="ship">Upload a CSV above to add them.</EmptyState> : (
            <div className="table-wrap"><table><thead><tr><th>Haulier</th><th>Collects from and delivers to</th></tr></thead>
              <tbody>{list.map((h) => <tr key={h.id}><td><b>{h.name}</b><div className="small muted">{h.emails.join(', ')}</div></td><td className="small">{h.areas.map((a) => <div key={a.id}>{a.port} → {a.area ?? 'any area'}{a.equipment ? ` · ${a.equipment}` : ''}</div>)}</td></tr>)}</tbody></table></div>
          )}
        </Card>
      </div>
    </>
  );
}
