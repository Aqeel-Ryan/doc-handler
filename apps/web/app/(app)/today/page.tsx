import Link from 'next/link';
import { redirect } from 'next/navigation';
import { api, me as getMe, getTr } from '@/lib/api';
import { fmtDay } from '@/lib/format';
import type { HomeData } from '@/lib/types';
import { Greeting } from '@/components/layout/Greeting';
import { ButtonLink, Card, EmptyState, SectionHeader, StatusPill } from '@/components/ui';
import { T, TD } from '@/components/T';
import { uiText } from '@/lib/tr';
import type { ReactNode } from 'react';

const FALLBACK_TZ = 'Asia/Qatar';
const SHOWN = 5;
/** What the alert kinds mean for a job's risk, in the person's words. */
const RISK_ALERT: Record<string, string> = { customs_hold: uiText('Held by customs'), arrival_moved: uiText('Arrival moved'), late_change_escalated: uiText('A late change is waiting for a decision'), bonded_due: uiText('Bonded storage is running out'), sanctions_hit: uiText('A sanctions check found a match') };

interface TaskRow { id: string; source: string; segment?: string; actionable?: boolean; tab: string; reference: string; title: string; href: string; deadline: string | null; alert?: { kind: string; read_at: string | null } }
interface RiskRow { key: string; reference: string; why: ReactNode; href: string; due: string | null }

/**
 * Home, for the people who work shipment files: two lists and nothing else. "What needs me now": the top of Tasks. "Jobs at risk": a delay, a customs hold, or a deadline within 48 hours. Everything
 * else is in Tasks (to act on) or in Reports (to look back).
 */
export default async function TodayPage() {
  const tr = await getTr();
  const me = await getMe();
  const depts = me?.departments ?? [];
  // A new company's Owner first says how the company is organised.
  if (me?.setup?.needs_setup) redirect('/setup');
  if (me?.user && depts.length < 6 && !depts.some((d) => d === 'documentation' || d === 'operations' || d === 'customs')) redirect('/jobs');
  const can = (p: string) => !!me?.permissions.includes(p);
  // First visit: people who can create shipments get the guided first shipment (skippable, reopenable).
  if (me?.user && !me.user.onboarding_done_at && can('shipment.create')) redirect('/guided');
  const [h, tk] = await Promise.all([
    api<HomeData>('/home'),
    api<{ tasks: TaskRow[] }>('/tasks').catch(() => ({ tasks: [] as TaskRow[] })),
  ]);
  const now = new Date();
  const tz = h.timezone || me?.user?.timezone || FALLBACK_TZ;
  const first = me?.user?.display_name.split(' ')[0];

  // Several tasks of the same kind on one job are one line ("Check extracted data" x 5), so the list is short.
  const todo = tk.tasks.filter((x) => (x.actionable ?? x.tab !== 'waiting'));
  const grouped = new Map<string, TaskRow & { n: number }>();
  for (const x of todo) { const k = `${x.reference}|${x.title}`; const g = grouped.get(k); if (g) g.n++; else grouped.set(k, { ...x, n: 1 }); }
  const lines = [...grouped.values()];
  const need = lines.slice(0, SHOWN);
  const needMore = Math.max(0, lines.length - need.length);
  const soon = now.getTime() + 48 * 3_600_000;
  const risks = new Map<string, RiskRow>();
  for (const p of h.problems) {
    if (!p.deadline_at || new Date(p.deadline_at).getTime() > soon) continue;
    const late = new Date(p.deadline_at).getTime() < now.getTime();
    if (!risks.has(p.shipment_id)) risks.set(p.shipment_id, { key: p.shipment_id, reference: p.shipment_reference, why: `${p.title} · ${late ? tr('overdue since {date}', { date: fmtDay(p.deadline_at, tz) }) : tr('due {date}', { date: fmtDay(p.deadline_at, tz) })}`, href: `/shipments/${p.shipment_id}`, due: p.deadline_at });
  }
  for (const x of tk.tasks) {
    if (x.source !== 'alert' || x.alert?.read_at || !x.alert || !RISK_ALERT[x.alert.kind]) continue;
    if (!risks.has(x.id)) risks.set(x.id, { key: x.id, reference: x.reference, why: <TD>{RISK_ALERT[x.alert.kind]!}</TD>, href: x.href, due: null });
  }
  const atRisk = [...risks.values()].sort((a, b) => (a.due ? new Date(a.due).getTime() : Infinity) - (b.due ? new Date(b.due).getTime() : Infinity));

  return (
    <>
      <div className="today-head">
        <div className="greeting"><Greeting name={first} serverZone={tz} serverNow={now.toISOString()} /></div>
      </div>

      <SectionHeader title={tr('What needs me now')} id="needs-me" action={tk.tasks.length > 0 ? <ButtonLink href="/tasks"><T>See all tasks</T></ButtonLink> : undefined} />
      {need.length === 0 ? (
        <Card><EmptyState title={tr('Nothing needs you right now.')}><T>New things appear here as they come in.</T></EmptyState></Card>
      ) : (
        <ul className="task-list" aria-labelledby="needs-me" style={{ listStyle: 'none', margin: 0, padding: 0 }} data-testid="home-needs">
          {need.map((x) => (
            <Card as="li" key={x.id} className="waiting-row">
              <div><b dir="auto">{x.title}{x.n > 1 ? ` × ${x.n}` : ''}</b><p className="small muted" dir="auto">{x.reference}</p></div>
              <span className="actions"><ButtonLink variant="primary" href={x.href}><T>Open</T></ButtonLink></span>
            </Card>
          ))}
        </ul>
      )}
      {needMore > 0 && <p className="more-link"><Link href="/tasks">{needMore} <T>more in Tasks</T></Link></p>}

      <SectionHeader title={tr('Jobs at risk')} id="at-risk" />
      {atRisk.length === 0 ? (
        <Card><EmptyState title={tr('No job is at risk.')} icon="clock"><T>A delay, a customs hold or a deadline within 48 hours shows up here.</T></EmptyState></Card>
      ) : (
        <ul className="task-list" aria-labelledby="at-risk" style={{ listStyle: 'none', margin: 0, padding: 0 }} data-testid="home-risk">
          {atRisk.map((r) => (
            <Card as="li" key={r.key} className="waiting-row">
              <StatusPill tone="need"><T>At risk</T></StatusPill>
              <div><b>{r.reference}</b><p dir="auto">{r.why}</p></div>
              <span className="actions"><ButtonLink href={r.href}><T>Open</T></ButtonLink></span>
            </Card>
          ))}
        </ul>
      )}
    </>
  );
}
