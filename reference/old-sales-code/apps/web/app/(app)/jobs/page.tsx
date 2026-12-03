import { TriageList } from '@/components/features/jobs/TriageList';
import Link from 'next/link';
import { api, me as getMe, getTr } from '@/lib/api';
import type { DepartmentInfo, TriageItem } from '@/lib/types';
import { JobsBoard, type JobsKpis } from '@/components/features/bookings/JobsBoard';
import type { BoardActivity, BoardRow } from '@/components/features/bookings/ListBoard';
import { Card, Icon } from '@/components/ui';
import { T } from '@/components/T';

/** A person's jobs: what is in their department now, and what they handed on. Only their own department's work is returned by the API. */
export default async function JobsPage({ searchParams }: { searchParams: Promise<{ scope?: string; department?: string; q?: string }> }) {
  const tr = await getTr();
  const { scope, department, q } = await searchParams;
  const handedOn = scope === 'handed_on';
  const me = await getMe();
  const depts = me?.departments ?? [];
  const seesAll = depts.length >= 6;
  const params = new URLSearchParams();
  if (handedOn) params.set('scope', 'handed_on');
  if (department) params.set('department', department);
  if (q) params.set('q', q);
  const [board, catalogue, triage] = await Promise.all([
    api<{ rows: BoardRow[]; activity: BoardActivity[]; kpis: JobsKpis }>(`/jobs/board${params.size ? `?${params}` : ''}`),
    api<DepartmentInfo[]>('/departments'),
    api<TriageItem[]>('/inbound-triage').catch(() => [] as TriageItem[]),
  ]);
  // The unallocated enquiries queue: enquiries nobody owns yet. Owners and Managers only (anyone else is refused by the API and sees nothing).
  const unallocated = me?.user?.role === 'owner' || me?.user?.role === 'manager'
    ? await api<{ alert_after_hours: number; items: Array<{ id: string; reference: string; customer_name: string | null; waiting_hours: number; overdue: boolean }> }>('/enquiries/unallocated').catch(() => null)
    : null;
  const mine = depts.length === 1 ? catalogue.find((c) => c.department === depts[0]) : null;
  const title = seesAll ? tr('All jobs') : depts.length > 1 ? me?.user?.department_name ?? tr('My jobs') : mine ? mine.workspace : tr('My jobs');
  const subtitle = mine ? `${mine.label}: ${mine.owns}.` : depts.length > 1 && !seesAll ? `${tr('Your department covers')} ${catalogue.filter((c) => depts.includes(c.department)).map((c) => c.short).join(', ')}.` : tr('What is in your department now, and what you handed on.');
  const link = (h: boolean) => `/jobs${h ? '?scope=handed_on' : ''}`;
  return (
    <>
      {unallocated && unallocated.items.length > 0 && (
        <div className="bk-pre">
          <details className="bk-triage" open={unallocated.items.some((i) => i.overdue)}>
            <summary><Icon name="alert" size={18} /><b>{unallocated.items.length} {unallocated.items.length === 1 ? tr('unallocated enquiry') : tr('unallocated enquiries')}</b><span className="muted">{tr('Nobody owns these yet. Open one and allocate it to a Sales manager.')}</span></summary>
            <ul>
              {unallocated.items.map((i) => (
                <li key={i.id}><Link href={`/jobs/${i.id}`}>{i.reference}</Link>{i.customer_name ? ` · ${i.customer_name}` : ''} · {Math.floor(i.waiting_hours)} {tr('h waiting')}{i.overdue ? ` · ${tr('overdue')}` : ''}</li>
              ))}
            </ul>
          </details>
        </div>
      )}
      {triage.length > 0 && (
        <div className="bk-pre">
          <details className="bk-triage">
            <summary><Icon name="alert" size={18} /><b>{triage.length} {triage.length === 1 ? tr('mail needs a person') : tr('mails need a person')}</b><span className="muted"><T>MARSA would not guess about these. Open to read them and decide.</T></span><Icon name="chevronDown" size={16} /></summary>
            <TriageList items={triage} />
          </details>
        </div>
      )}
      {depts.length === 0 && me?.user && <div className="bk-pre"><Card className="card-pad"><b><T>You have no department yet.</T></b><p className="secondary" style={{ margin: '6px 0 0' }}><T>Ask the Owner to give you one on the Team page. You will then see your department&apos;s jobs here.</T></p></Card></div>}
      <form action="/jobs" method="get" className="jobs-search" role="search" data-testid="jobs-search">
        {handedOn && <input type="hidden" name="scope" value="handed_on" />}
        <Icon name="search" size={18} />
        <input type="search" name="q" defaultValue={q ?? ''} placeholder={tr('Find a job: job number, customer, container, B/L or booking number')} aria-label={tr('Find a job')} />
        <button className="button" type="submit"><T>Search</T></button>
        {q && <Link className="muted" href={link(handedOn)}><T>Clear</T></Link>}
      </form>
      <JobsBoard title={title} subtitle={subtitle} rows={board.rows} activity={board.activity} kpis={board.kpis}
        actions={<>
          <nav className="bk-scope" aria-label={tr('Job lists')}>
            <Link aria-current={!handedOn ? 'page' : undefined} href={link(false)}>{seesAll ? tr('In departments now') : tr('In my queue')}</Link>
            <Link aria-current={handedOn ? 'page' : undefined} href={link(true)}><T>Handed on</T></Link>
          </nav>
          {me?.permissions.includes('job.create') && depts.some((d) => d === 'sales') && <Link className="button primary" href="/jobs/new"><T>New enquiry</T></Link>}
        </>} />
    </>
  );
}
