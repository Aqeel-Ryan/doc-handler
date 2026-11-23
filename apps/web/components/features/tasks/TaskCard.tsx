import { uiText } from '@/lib/tr';
import Link from 'next/link';
import { Card, Icon } from '@/components/ui';
import { ReassignTask } from '@/components/features/tasks/ReassignTask';
import { TD } from '@/components/T';
import { getTr } from '@/lib/api';

export interface TaskRow {
  id: string; module: string; reference: string; client: string | null; title: string; explanation: string;
  route: { origin: string | null; destination: string | null } | null; owner: { user_id: string; name: string; explicit: boolean };
  since: string; deadline: string | null; href: string;
  title_code?: string; title_params?: Record<string, string>; explanation_code?: string; explanation_params?: Record<string, string>;
}
const MODULE_LABEL: Record<string, string> = { inbox: uiText('Inbox'), documents: uiText('Documents'), bookings: uiText('Bookings'), quotes: uiText('Quotes'), customs: uiText('Customs'), tracking: uiText('Tracking'), invoices: uiText('Invoices'), insights: uiText('Insights') };

/** One task row: where it is from, what to do, why (with the real values), the route, who owns it, and how old it is. */
export async function TaskCard({ t, people }: { t: TaskRow; people?: Array<{ id: string; display_name: string }> }) {
  const tr = await getTr();
  const initials = t.owner.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <Card className="task-card">
      <Link href={t.href} className="task-main">
        <span className="task-meta"><span className="task-mod"><TD>{MODULE_LABEL[t.module] ?? t.module}</TD></span>{t.reference}{t.client ? ` · ${t.client}` : ''}</span>
        <b>{t.title_code ? <TD vars={t.title_params}>{t.title_code}</TD> : t.title}</b>
        <span className="task-why">{t.explanation_code ? <TD vars={t.explanation_params}>{t.explanation_code}</TD> : t.explanation}</span>
      </Link>
      <div className="task-foot">
        <span className="small muted">
          {t.route ? <><Icon name="ship" size={14} /> {t.route.origin ?? '?'} → {t.route.destination ?? '?'} · </> : null}
          {t.deadline ? tr('Due {v0}', { v0: new Date(t.deadline).toLocaleDateString() }) : tr('Since {v0}', { v0: new Date(t.since).toLocaleDateString() })}
        </span>
        <span className="task-owner">
          <span className="avatar" title={`${t.owner.name}${t.owner.explicit ? '' : ' (default owner)'}`} aria-label={tr('Owner: {name}', { name: t.owner.name })}>{initials}</span>
          <span className="small">{t.owner.name}</span>
          {people && <ReassignTask taskId={t.id} ownerId={t.owner.user_id} people={people} />}
        </span>
      </div>
    </Card>
  );
}
