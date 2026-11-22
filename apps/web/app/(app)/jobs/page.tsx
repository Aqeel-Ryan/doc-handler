import { TriageList } from '@/components/features/jobs/TriageList';
import Link from 'next/link';
import { api, me as getMe, getTr } from '@/lib/api';
import type { DepartmentInfo, JobItem, TriageItem } from '@/lib/types';
import { JobTable } from '@/components/features/jobs/JobParts';
import { ButtonLink, Card, EmptyState, Icon, SearchInput } from '@/components/ui';
import { T, TD } from '@/components/T';

/** A person's jobs: what is in their department now, and what they handed on. Only their own department's work is returned by the API. */
export default async function JobsPage({ searchParams }: { searchParams: Promise<{ scope?: string; department?: string; q?: string }> }) {
  const tr = await getTr();
  const { scope, department, q } = await searchParams;
  const handedOn = scope === 'handed_on';
  const me = await getMe();
  const depts = me?.departments ?? [];
  const sees = depts.length > 1; // more than one function in view: show which function holds each job
  const seesAll = depts.length >= 6;
  const params = new URLSearchParams();
  if (handedOn) params.set('scope', 'handed_on');
  if (department) params.set('department', department);
  if (q) params.set('q', q);
  const [rows, catalogue, triage] = await Promise.all([api<JobItem[]>(`/jobs${params.size ? `?${params}` : ''}`), api<DepartmentInfo[]>('/departments'), api<TriageItem[]>('/inbound-triage').catch(() => [] as TriageItem[])]);
  const mine = depts.length === 1 ? catalogue.find((c) => c.department === depts[0]) : null;
  const href = (change: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(change)) if (v === null) p.delete(k); else p.set(k, v);
    return `/jobs${p.size ? `?${p}` : ''}`;
  };
  return (
    <>
      <div className="page-head">
        <h1>{seesAll ? tr('All jobs') : sees ? me?.user?.department_name ?? tr('My jobs') : mine ? <TD>{mine.workspace}</TD> : tr('My jobs')}</h1>
        {me?.permissions.includes('job.create') && depts.some((d) => d === 'sales') && <ButtonLink variant="primary" icon="plus" href="/jobs/new" style={{ marginInlineStart: 'auto' }}><T>New enquiry</T></ButtonLink>}
      </div>
      <TriageList items={triage} />
      {mine && <p className="secondary" style={{ marginBlockStart: -8 }}><TD>{mine.label}</TD>: <TD>{mine.owns}</TD>.</p>}
      {sees && !seesAll && <p className="secondary" style={{ marginBlockStart: -8 }}><T>Your department covers</T> {catalogue.filter((c) => depts.includes(c.department)).map((c) => <span key={c.department}><TD>{c.short}</TD> </span>)}.</p>}
      {depts.length === 0 && me?.user && <Card className="card-pad"><b><T>You have no department yet.</T></b><p className="secondary" style={{ margin: '6px 0 0' }}><T>Ask the Owner to give you one on the Team page. You will then see your department&apos;s jobs here.</T></p></Card>}
      <nav className="stab-nav" aria-label={tr('Job lists')} style={{ marginBlockEnd: 16 }}>
        <Link className={`stab ${!handedOn ? 'on' : ''}`} aria-current={!handedOn ? 'page' : undefined} href={href({ scope: null })}><Icon name="users" size={18} />{seesAll ? tr('In departments now') : tr('In my queue')}</Link>
        <Link className={`stab ${handedOn ? 'on' : ''}`} aria-current={handedOn ? 'page' : undefined} href={href({ scope: 'handed_on' })}><Icon name="arrow" size={18} /><T>Handed on</T></Link>
      </nav>
      <div className="actions toolbar" style={{ marginBlockEnd: 16 }}>
        <SearchInput action="/jobs" defaultValue={q ?? ''} placeholder={tr('Find a job, customer or cargo')} hidden={{ ...(handedOn ? { scope: 'handed_on' } : {}), ...(department ? { department } : {}) }} />
        {sees && (
          <span className="actions">
            <Link className={`button ${!department ? 'primary' : ''}`} href={href({ department: null })}><T>All</T></Link>
            {catalogue.filter((c) => depts.includes(c.department)).map((c) => <Link key={c.department} className={`button ${department === c.department ? 'primary' : ''}`} href={href({ department: c.department })}><TD>{c.short}</TD></Link>)}
          </span>
        )}
      </div>
      {rows.length === 0
        ? <Card><EmptyState title={handedOn ? tr('Nothing handed on yet.') : q ? tr('No job matches that search.') : tr('No jobs waiting.')} icon="box" /></Card>
        : <Card><JobTable rows={rows} showDepartment={sees} /></Card>}
    </>
  );
}
