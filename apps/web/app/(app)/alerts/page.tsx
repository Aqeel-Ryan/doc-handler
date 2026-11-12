import Link from 'next/link';
import { api, me as getMe, requireDepartmentFor } from '@/lib/api';
import { AlertRow, MarkAllRead, type AlertData } from '@/components/features/alerts/Alerts';
import { Card, EmptyState } from '@/components/ui';

/**
 * Alerts: a general list for the signed-in person, newest first. Only deletion alerts exist for now; other kinds
 * can be added by giving them a `kind` and a row component. Read state is stored per person on the server.
 */
export default async function AlertsPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  await requireDepartmentFor('files');
  const { filter } = await searchParams;
  const all = filter === 'all';
  const [rows, me] = await Promise.all([api<AlertData[]>(`/alerts?filter=${all ? 'all' : 'unread'}`), getMe()]);
  const tz = me?.user?.timezone ?? 'Asia/Qatar';
  const unread = rows.filter((r) => !r.read_at).length;
  return (
    <>
      <div className="page-head">
        <h1>Alerts</h1>
        <MarkAllRead disabled={unread === 0} />
      </div>
      <div className="actions" role="tablist" aria-label="Filter" style={{ marginBlockEnd: 16 }}>
        <Link role="tab" aria-selected={!all} className={`button ${!all ? 'primary' : ''}`} href="/alerts">Unread</Link>
        <Link role="tab" aria-selected={all} className={`button ${all ? 'primary' : ''}`} href="/alerts?filter=all">All</Link>
      </div>
      {rows.length === 0 ? (
        <Card><EmptyState title={all ? 'No alerts yet.' : 'No unread alerts.'} icon="bell" /></Card>
      ) : (
        <ul className="task-list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {rows.map((a) => <AlertRow key={a.id} a={a} zone={tz} />)}
        </ul>
      )}
    </>
  );
}
