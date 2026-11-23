import { api, me as getMe } from '@/lib/api';
import { TasksBoard, type BoardTask, type TaskActivity, type TaskTab } from '@/components/features/tasks/TasksBoard';

const TABS: TaskTab[] = ['needs_you', 'waiting', 'ready'];

/** Every module's work in one list: what needs a person, what is waiting on someone else, what is ready to send. Only your modules and your shipments. */
export default async function TasksPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: raw } = await searchParams;
  const tab: TaskTab = TABS.includes(raw as TaskTab) ? (raw as TaskTab) : 'needs_you';
  const [{ counts, tasks }, activity, me] = await Promise.all([
    api<{ counts: Record<TaskTab, number>; tasks: BoardTask[] }>('/tasks'),
    api<TaskActivity[]>('/tasks/activity').catch(() => [] as TaskActivity[]),
    getMe(),
  ]);
  const canAssign = !!me?.permissions.includes('assignment.manage') && me.user?.role !== 'sales_manager' && me.user?.role !== 'sales_coordinator';
  const people = canAssign ? await api<Array<{ id: string; display_name: string }>>('/team/people') : undefined;
  return <TasksBoard tasks={tasks} counts={counts} activity={activity} meId={me?.user?.id ?? ''} canAssign={canAssign} isManager={['owner', 'manager'].includes(me?.user?.role ?? '')} people={people} initialTab={tab} />;
}
