import Link from 'next/link';
import { api, me as getMe, t as getT } from '@/lib/api';
import { Card } from '@/components/ui';
import type { Hit } from '@/components/features/sanctions/SanctionsPanel';
import { Uploader } from '@/components/features/sanctions/Uploader';
import { ThresholdForm } from '@/components/features/sanctions/ThresholdForm';

interface ListRow { id: string; name: string; version: string; list_date: string; entries: number; status: 'active' | 'superseded'; source_note: string | null }

export default async function SanctionsPage() {
  const [d, me, lists, hits] = await Promise.all([getT(), getMe(), api<{ lists: ListRow[]; threshold: number }>('/sanctions/lists'), api<Array<Hit & { reference: string; shipment_id: string }>>('/sanctions/hits')]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^sx_/.test(k))) as Record<string, string>;
  const manage = !!me?.permissions.includes('sanctions.manage');
  const release = !!me?.permissions.includes('sanctions.release');
  return (
    <>
      <div className="page-head"><h1>{t.sx_page_title}</h1><p dir="auto">{t.sx_page_intro}</p></div>
      <Card className="card-pad" style={{ marginBlockEnd: 16 }}>
        <h2 className="card-title">{t.sx_lists}</h2>
        {lists.lists.length === 0 ? <p data-testid="no-lists">{t.sx_no_lists}</p> : (
          <table><tbody>{lists.lists.map((l) => <tr key={l.id} data-testid="list-row" data-status={l.status}><td dir="auto">{l.name}</td><td>{l.version}</td><td>{l.list_date}</td><td>{l.entries} {t.sx_entries}</td><td>{l.status === 'active' ? t.sx_active : t.sx_superseded}</td></tr>)}</tbody></table>
        )}
        {manage && <ThresholdForm value={lists.threshold} t={t} />}
      </Card>
      {manage && <div style={{ marginBlockEnd: 16 }}><Uploader kind="list" t={t} /></div>}
      <Card className="card-pad">
        <h2 className="card-title">{t.sx_queue}</h2>
        {hits.length === 0 ? <p data-testid="no-hits">{t.sx_none}</p> : (
          <ul style={{ padding: 0, display: 'grid', gap: 8, margin: 0 }}>{hits.map((h) => (
            <div key={h.id}><p className="small" style={{ margin: '0 0 4px' }}><Link href={`/shipments/${h.shipment_id}`}>{h.reference}</Link></p><HitRowClient h={h} t={t} canDecide={release} /></div>
          ))}</ul>
        )}
      </Card>
    </>
  );
}

import { HitRowClient } from '@/components/features/sanctions/HitRowClient';
