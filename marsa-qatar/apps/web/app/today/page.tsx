import { api, t } from '@/lib/api';
import { FindingCard } from '@/components/FindingCard';
import { ProvenanceProvider } from '@/components/Provenance';
import type { Finding } from '@/lib/types';

export default async function TodayPage() {
  const d = await t();
  const items = await api<Finding[]>('/today');
  return (
    <ProvenanceProvider>
      <div className="page-head">
        <h1>{d.todayTitle}</h1>
        <span className="muted">{items.length} open · ranked by deadline proximity × severity × estimated cost</span>
      </div>
      {items.length === 0 ? (
        <div className="panel"><div className="empty">{d.nothingDue}</div></div>
      ) : (
        items.map((f) => (
          <div key={f.id}>
            <FindingCard f={f} d={d} showShipment />
            {f.rank && (
              <div className="score" style={{ margin: '-6px 4px 12px' }} title="urgency × severity × cost factor">
                score {f.rank.score} = urgency {f.rank.urgency.toFixed(1)} × severity {f.rank.severity} × cost {f.rank.cost.toFixed(2)}
              </div>
            )}
          </div>
        ))
      )}
    </ProvenanceProvider>
  );
}
