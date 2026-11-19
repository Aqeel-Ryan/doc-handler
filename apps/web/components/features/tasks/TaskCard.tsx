import Link from 'next/link';
import { Card, Icon } from '@/components/ui';

export interface TaskRow {
  id: string; module: string; reference: string; client: string | null; title: string; explanation: string;
  route: { origin: string | null; destination: string | null } | null; owner: { user_id: string | null; name: string | null } | null;
  since: string; deadline: string | null; href: string;
}
const MODULE_LABEL: Record<string, string> = { inbox: 'Inbox', documents: 'Documents', bookings: 'Bookings', quotes: 'Quotes', customs: 'Customs', tracking: 'Tracking', invoices: 'Invoices', insights: 'Insights' };

/** One task row: where it is from, what to do, why (with the real values), the route, who owns it, and how old it is. */
export function TaskCard({ t }: { t: TaskRow }) {
  const initials = t.owner?.name ? t.owner.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase() : null;
  return (
    <Card className="card-pad">
      <Link href={t.href} style={{ textDecoration: 'none', color: 'inherit', display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}>
          <div className="small muted">{MODULE_LABEL[t.module] ?? t.module} · {t.reference}{t.client ? ` · ${t.client}` : ''}</div>
          <b>{t.title}</b>
          <p className="secondary" style={{ margin: '4px 0 0' }}>{t.explanation}</p>
          <div className="small muted" style={{ marginBlockStart: 6 }}>
            {t.route ? <><Icon name="ship" size={14} /> {t.route.origin ?? '?'} → {t.route.destination ?? '?'} · </> : null}
            {t.deadline ? `Due ${new Date(t.deadline).toLocaleDateString()}` : `Since ${new Date(t.since).toLocaleDateString()}`}
          </div>
        </div>
        {t.owner && (initials
          ? <span className="avatar" title={t.owner.name ?? ''} aria-label={`Owner: ${t.owner.name}`}>{initials}</span>
          : <span className="avatar empty" aria-label="Not assigned yet" />)}
      </Link>
    </Card>
  );
}
