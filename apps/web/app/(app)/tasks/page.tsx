import { api, me as getMe, t as getT } from '@/lib/api';
import { TasksBoard, type BoardTask, type Segment, type SegmentCount, type TaskActivity } from '@/components/features/tasks/TasksBoard';

const SEGMENTS: Segment[] = ['review', 'send', 'errors', 'other'];

/** Every module's work in one list, in four segments: what needs review, what waits for your permission to send, what failed, and everything else (alerts included). Only your modules and your shipments. */
export default async function TasksPage({ searchParams }: { searchParams: Promise<{ segment?: string }> }) {
  const { segment: raw } = await searchParams;
  const [data, activity, me, d] = await Promise.all([
    api<{ tasks: BoardTask[]; segments: Record<Segment, SegmentCount>; default_segment: Segment }>('/tasks'),
    api<TaskActivity[]>('/tasks/activity').catch(() => [] as TaskActivity[]),
    getMe(),
    getT(),
  ]);
  const initial: Segment = SEGMENTS.includes(raw as Segment) ? (raw as Segment) : data.default_segment;
  const canAssign = !!me?.permissions.includes('assignment.manage') && me.user?.role !== 'sales_manager' && me.user?.role !== 'sales_coordinator';
  const people = canAssign ? await api<Array<{ id: string; display_name: string }>>('/team/people') : undefined;
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^(al|tm)_/.test(k))) as Record<string, string>;
  return <TasksBoard tasks={data.tasks} segments={data.segments} activity={activity} meId={me?.user?.id ?? ''} canAssign={canAssign} isManager={['owner', 'manager'].includes(me?.user?.role ?? '')} people={people} initial={initial} zone={me?.user?.timezone ?? 'Asia/Qatar'} t={t} />;
}
