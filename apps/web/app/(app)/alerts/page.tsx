import Link from 'next/link';
import { api, me as getMe, t as getT, getTr } from '@/lib/api';
import { AlertRow, MarkAllRead, type AlertData } from '@/components/features/alerts/Alerts';
import { Card, EmptyState } from '@/components/ui';

/**
 * Alerts: a general list for the signed-in person, newest first, for everyone (a Sales person handed a mail is told here too). Each kind has a row component. Read state is stored per person on the server.
 */
export default async function AlertsPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const tr = await getTr();
  const { filter } = await searchParams;
  const all = filter === 'all';
  const [rows, me, d] = await Promise.all([api<AlertData[]>(`/alerts?filter=${all ? 'all' : 'unread'}`), getMe(), getT()]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^(al|tm)_/.test(k))) as Record<string, string>;
  const tz = me?.user?.timezone ?? 'Asia/Qatar';
  const unread = rows.filter((r) => !r.read_at).length;
  return (
    <>
      <div className="page-head">
        <h1>{t.al_title}</h1>
        <MarkAllRead disabled={unread === 0} label={t.al_mark_all!} />
      </div>
      <div className="actions" role="tablist" aria-label={tr('Filter')} style={{ marginBlockEnd: 16 }}>
        <Link role="tab" aria-selected={!all} className={`button ${!all ? 'primary' : ''}`} href="/alerts">{t.al_unread}</Link>
        <Link role="tab" aria-selected={all} className={`button ${all ? 'primary' : ''}`} href="/alerts?filter=all">{t.al_all}</Link>
      </div>
      {rows.length === 0 ? (
        <Card><EmptyState title={all ? t.al_none_all! : t.al_none_unread!} icon="bell" /></Card>
      ) : (
        <ul className="task-list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {rows.map((a) => <AlertRow key={a.id} a={a} zone={tz} t={t} />)}
        </ul>
      )}
    </>
  );
}
