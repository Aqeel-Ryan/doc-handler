import Link from 'next/link';
import { api, me as getMe, getTr } from '@/lib/api';
import { EmptyState } from '@/components/ui';
import { TaskCard } from '@/components/features/tasks/TaskCard';
import { T, TD } from '@/components/T';
import { uiText } from '@/lib/tr';

type Tab = 'needs_you' | 'waiting' | 'ready';
interface Task {
  id: string; module: string; tab: Tab; reference: string; client: string | null; title: string; explanation: string;
  route: { origin: string | null; destination: string | null } | null; owner: { user_id: string; name: string; explicit: boolean }; since: string; deadline: string | null; href: string;
}
const TABS: Array<{ key: Tab; label: string }> = [{ key: 'needs_you', label: uiText('Needs you') }, { key: 'waiting', label: uiText('Waiting on others') }, { key: 'ready', label: uiText('Ready to send') }];
const EMPTY: Record<Tab, string> = { needs_you: 'Nothing needs you right now.', waiting: 'You are not waiting on anyone.', ready: 'No message is waiting for you to send.' };

/** Every module's work in one list: what needs a person, what is waiting on someone else, what is ready to send. Only your modules and your shipments. */
export default async function TasksPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const tr = await getTr();
  const { tab: raw } = await searchParams;
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : 'needs_you';
  const { counts, tasks } = await api<{ counts: Record<Tab, number>; tasks: Task[] }>('/tasks');
  const me = await getMe();
  const people = me?.permissions.includes('assignment.manage') && me.user?.role !== 'sales_manager' && me.user?.role !== 'sales_coordinator' ? await api<Array<{ id: string; display_name: string }>>('/team/people') : undefined;
  const shown = tasks.filter((t) => t.tab === tab);
  return (
    <>
      <div className="page-head"><h1><T>Tasks</T></h1></div>
      <nav className="stab-nav" aria-label={tr('Task lists')} style={{ marginBlockEnd: 16 }}>
        {TABS.map((t) => (
          <Link key={t.key} className={`stab ${tab === t.key ? 'on' : ''}`} aria-current={tab === t.key ? 'page' : undefined} href={`/tasks?tab=${t.key}`}>
            <TD>{t.label}</TD> <span className="badge" aria-label={tr('{v0} tasks', { v0: counts[t.key] })}>{counts[t.key]}</span>
          </Link>
        ))}
      </nav>
      {shown.length === 0 ? <EmptyState title={EMPTY[tab]} /> : (
        <div className="stack">
          {shown.map((t) => (
            <TaskCard key={t.id} t={t} people={people} />
          ))}
        </div>
      )}
    </>
  );
}
