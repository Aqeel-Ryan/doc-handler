import Link from 'next/link';
import { api } from '@/lib/api';
import { Card, EmptyState, Icon } from '@/components/ui';

type Tab = 'needs_you' | 'waiting' | 'ready';
interface Task {
  id: string; module: string; tab: Tab; reference: string; client: string | null; title: string; explanation: string;
  route: { origin: string | null; destination: string | null } | null; owner: { name: string | null } | null; since: string; deadline: string | null; href: string;
}
const TABS: Array<{ key: Tab; label: string }> = [{ key: 'needs_you', label: 'Needs you' }, { key: 'waiting', label: 'Waiting on others' }, { key: 'ready', label: 'Ready to send' }];
const MODULE_LABEL: Record<string, string> = { inbox: 'Inbox', documents: 'Documents', bookings: 'Bookings', quotes: 'Quotes', customs: 'Customs', tracking: 'Tracking', invoices: 'Invoices', insights: 'Insights' };
const EMPTY: Record<Tab, string> = { needs_you: 'Nothing needs you right now.', waiting: 'You are not waiting on anyone.', ready: 'No message is waiting for you to send.' };

/** Every module's work in one list: what needs a person, what is waiting on someone else, what is ready to send. Only your modules and your shipments. */
export default async function TasksPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : 'needs_you';
  const { counts, tasks } = await api<{ counts: Record<Tab, number>; tasks: Task[] }>('/tasks');
  const shown = tasks.filter((t) => t.tab === tab);
  return (
    <>
      <div className="page-head"><h1>Tasks</h1></div>
      <nav className="stab-nav" aria-label="Task lists" style={{ marginBlockEnd: 16 }}>
        {TABS.map((t) => (
          <Link key={t.key} className={`stab ${tab === t.key ? 'on' : ''}`} aria-current={tab === t.key ? 'page' : undefined} href={`/tasks?tab=${t.key}`}>
            {t.label} <span className="badge" aria-label={`${counts[t.key]} tasks`}>{counts[t.key]}</span>
          </Link>
        ))}
      </nav>
      {shown.length === 0 ? <EmptyState title={EMPTY[tab]} /> : (
        <div className="stack">
          {shown.map((t) => (
            <Card key={t.id} className="card-pad">
              <Link href={t.href} style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}>
                <div className="small muted">{MODULE_LABEL[t.module] ?? t.module} · {t.reference}{t.client ? ` · ${t.client}` : ''}</div>
                <b>{t.title}</b>
                <p className="secondary" style={{ margin: '4px 0 0' }}>{t.explanation}</p>
                <div className="small muted" style={{ marginBlockStart: 6 }}>
                  {t.route ? <><Icon name="ship" size={14} /> {t.route.origin ?? '?'} → {t.route.destination ?? '?'} · </> : null}
                  {t.deadline ? `Due ${new Date(t.deadline).toLocaleDateString()}` : `Since ${new Date(t.since).toLocaleDateString()}`}
                </div>
              </Link>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
