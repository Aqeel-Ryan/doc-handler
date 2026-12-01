import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { api, me as getMe, getTr } from '@/lib/api';
import { ButtonLink, Card, EmptyState } from '@/components/ui';
import { TaskCard, type TaskRow } from '@/components/features/tasks/TaskCard';
import { T, TD } from '@/components/T';
import { CustomsHome, type CustomsHomeData } from '@/components/features/jobs/CustomsHome';
import { QuotesBoard, type QuoteActivity, type QuoteKpis } from '@/components/features/bookings/QuotesBoard';
import type { BoardRow } from '@/components/features/bookings/ListBoard';

interface Home {
  module: string; label: string;
  kpis: Array<{ label: string; value: number; href?: string }>;
  counts: { needs_you: number; waiting: number; ready: number };
  tasks: TaskRow[];
  customs?: CustomsHomeData;
  actions: Array<{ label: string; href: string; primary?: boolean }>;
}

/** A module's own home: its numbers, its queue, its main actions. Only for a module the company has (the server refuses the rest). */
export default async function ModuleHome({ params }: { params: Promise<{ module: string }> }) {
  const tr = await getTr();
  const { module } = await params;
  if (module === 'inbox') redirect('/inbox'); // the Inbox is Core
  const me = await getMe();
  if (me && !me.modules.includes(module)) {
    if (!['sales', 'ops_docs', 'customs', 'transport', 'accounts'].includes(module)) notFound();
    redirect(`/not-in-plan?module=${module}`);
  }
  if (module === 'sales') {
    const board = await api<{ rows: BoardRow[]; activity: QuoteActivity[]; kpis: QuoteKpis }>('/sales/quotes-board');
    const canCreate = !!me?.permissions.includes('job.create');
    return <QuotesBoard rows={board.rows} activity={board.activity} kpis={board.kpis} initial={{ tab: 'todo', stages: [], statuses: [] }} meId={me?.user?.id ?? ''}
      actions={canCreate ? <Link className="button primary" href="/jobs/new"><T>New enquiry</T></Link> : null} />;
  }
  const h = await api<Home>(`/modules/${module}/home`);
  const ENTRY_LABEL: Record<string, string> = { customs: tr('New customs request'), transport: tr('New delivery request'), accounts: tr('New job to bill'), ops_docs: tr('New job from documents or a booking') };
  const startJob = me?.permissions.includes('job.create') && ENTRY_LABEL[module] ? <p><Link className="button primary" href={`/jobs/new?start=${module}`} data-testid="start-job">{ENTRY_LABEL[module]}</Link></p> : null;
  const people = me?.permissions.includes('assignment.manage') && me.user?.role !== 'sales_manager' && me.user?.role !== 'sales_coordinator' ? await api<Array<{ id: string; display_name: string }>>('/team/people') : undefined;
  return (
    <>
      <div className="page-head">
        <h1><TD>{h.label}</TD></h1>
        {h.actions.filter((a) => a.primary).map((a) => <ButtonLink key={a.href} variant="primary" href={a.href} style={{ marginInlineStart: 'auto' }}><TD>{a.label}</TD></ButtonLink>)}
      </div>
      {h.kpis.length > 0 && (
        <div className="stack" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBlockEnd: 16 }}>
          {h.kpis.map((k) => (
            <Card key={k.label} className="card-pad">
              {k.href ? <Link href={k.href} style={{ textDecoration: 'none', color: 'inherit' }}><div className="small muted"><TD>{k.label}</TD></div><b style={{ fontSize: 28 }}>{k.value}</b></Link>
                : <><div className="small muted"><TD>{k.label}</TD></div><b style={{ fontSize: 28 }}>{k.value}</b></>}
            </Card>
          ))}
        </div>
      )}
      <h2 className="card-title" style={{ marginBlockEnd: 8 }}><T>Needs you (</T>{h.counts.needs_you}<T>) · Waiting on others (</T>{h.counts.waiting}<T>) · Ready to send (</T>{h.counts.ready})</h2>
      {startJob}
      {h.customs && <CustomsHome d={h.customs} />}
      {h.tasks.length === 0 ? <EmptyState title={tr('Nothing to do here right now.')} /> : <div className="stack">{h.tasks.map((t) => <TaskCard key={t.id} t={t} people={people && (['owner', 'manager'].includes(me?.user?.role ?? '') || t.owner.user_id === me?.user?.id) ? people : undefined} />)}</div>}
      {h.actions.filter((a) => !a.primary).length > 0 && (
        <p className="secondary" style={{ marginBlockStart: 16 }}><T>Also:</T> {h.actions.filter((a) => !a.primary).map((a, i) => <span key={a.href}>{i ? ' · ' : ''}<Link href={a.href}><TD>{a.label}</TD></Link></span>)}</p>
      )}
      <p className="small muted"><Link href="/tasks"><T>All tasks</T></Link></p>
    </>
  );
}
