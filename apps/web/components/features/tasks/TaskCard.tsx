import Link from 'next/link';
import { Card, Icon } from '@/components/ui';
import { ReassignTask } from '@/components/features/tasks/ReassignTask';
import { T } from '@/components/T';
import { getTr } from '@/lib/api';

export interface TaskRow {
  id: string; module: string; reference: string; client: string | null; title: string; explanation: string;
  route: { origin: string | null; destination: string | null } | null; owner: { user_id: string; name: string; explicit: boolean };
  since: string; deadline: string | null; href: string;
}
const MODULE_LABEL: Record<string, string> = { inbox: 'Inbox', documents: 'Documents', bookings: 'Bookings', quotes: 'Quotes', customs: 'Customs', tracking: 'Tracking', invoices: 'Invoices', insights: 'Insights' };

/** One task row: where it is from, what to do, why (with the real values), the route, who owns it, and how old it is. */
export async function TaskCard({ t, people }: { t: TaskRow; people?: Array<{ id: string; display_name: string }> }) {
  const tr = await getTr();
  const initials = t.owner.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <Card className="card-pad">
      <Link href={t.href} style={{ textDecoration: 'none', color: 'inherit', display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}>
          <div className="small muted">{MODULE_LABEL[t.module] ?? t.module} · {t.reference}{t.client ? ` · ${t.client}` : ''}</div>
          <b>{t.title}</b>
          <p className="secondary" style={{ margin: '4px 0 0' }}>{t.explanation}</p>
          <div className="small muted" style={{ marginBlockStart: 6 }}>
            {t.route ? <><Icon name="ship" size={14} /> {t.route.origin ?? '?'} → {t.route.destination ?? '?'} · </> : null}
            {t.deadline ? tr('Due {v0}', { v0: new Date(t.deadline).toLocaleDateString() }) : tr('Since {v0}', { v0: new Date(t.since).toLocaleDateString() })}
          </div>
        </div>
        <span className="avatar" title={`${t.owner.name}${t.owner.explicit ? '' : ' (default owner)'}`} aria-label={tr('Owner: {name}', { name: t.owner.name })}>{initials}</span>
      </Link>
      {people && <div className="small" style={{ marginBlockStart: 8 }}><T>Owner:</T> <ReassignTask taskId={t.id} ownerId={t.owner.user_id} people={people} /></div>}
    </Card>
  );
}
