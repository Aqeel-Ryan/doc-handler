import Link from 'next/link';
import { redirect } from 'next/navigation';
import { api, me as getMe, getTr } from '@/lib/api';
import { fmtDay } from '@/lib/format';
import { itemWords } from '@/lib/words';
import { startHref } from '@/lib/walk';
import type { HomeData } from '@/lib/types';
import { Greeting } from '@/components/layout/Greeting';
import { ButtonLink, Card, Chip, EmptyState, Icon, IconDisc, SearchInput, SectionHeader, StatusPill } from '@/components/ui';
import { T } from '@/components/T';

const FALLBACK_TZ = 'Asia/Qatar';
const CHIPS_SHOWN = 3;

type NeedRow = {
  id: string; reference: string; arrival: boolean; problems: number; docs: HomeData['documents'];
  titles: string[]; due: string | null; overdue: boolean; count: number;
};
type WaitRow = { id: string; reference: string; count: number; latest: HomeData['waiting'][number] };

/** Today: a high-level overview. One row per shipment that needs you or is waiting on others; detail lives on the shipment. */
export default async function TodayPage() {
  const tr = await getTr();
  const me = await getMe();
  // Today is the shipment-file overview: Operations and Customs (and Owners / Managers). Other departments work from their jobs.
  const depts = me?.departments ?? [];
  // A new company's Owner first says how the company is organised.
  if (me?.setup?.needs_setup) redirect('/setup');
  if (me?.user && depts.length < 6 && !depts.some((d) => d === 'documentation' || d === 'operations' || d === 'customs')) redirect('/jobs');
  const h = await api<HomeData>('/home');
  const can = (p: string) => !!me?.permissions.includes(p);
  // First visit: people who can create shipments get the guided first shipment (skippable, reopenable).
  if (me?.user && !me.user.onboarding_done_at && can('shipment.create')) redirect('/guided');
  const now = new Date();
  const tz = h.timezone || me?.user?.timezone || FALLBACK_TZ;
  const first = me?.user?.display_name.split(' ')[0];
  const needs = needRows(h, now);
  const waits = waitRows(h);

  return (
    <>
      <div className="today-head">
        <div className="greeting">
          <Greeting name={first} serverZone={tz} serverNow={now.toISOString()} />
          <p className="secondary" style={{ margin: '6px 0 0' }}><T>Shipments that need action today.</T></p>
        </div>
        <SearchInput />
      </div>

      <div className="summary-pills" aria-label={tr('Summary')}>
        <StatusPill tone="need" large>{h.counts.needYou} <T>action required</T></StatusPill>
        <StatusPill tone="wait" large>{h.counts.waiting} <T>pending</T></StatusPill>
        <StatusPill tone="ok" large>{h.counts.clearToday} <T>completed</T></StatusPill>
      </div>

      <SectionHeader title={tr('Action required')} id="needs-you" action={h.documents[0] && can('finding.resolve') ? <ButtonLink variant="primary" href={startHref(h.documents[0].document_id, 'all', '/today')}><T>Review all</T> {h.documents.length}</ButtonLink> : undefined} />
      {needs.length === 0 ? (
        <Card><EmptyState title={tr('No action required right now.')}><T>Problems due in the next 72 hours show up here.</T></EmptyState></Card>
      ) : (
        <ul className="task-list" aria-labelledby="needs-you" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {needs.map((r) => (
            <Card as="li" key={r.id} className="waiting-row">
              <StatusPill tone="need">{r.count}</StatusPill>
              <div>
                <b>{r.reference}</b>
                <p>{summary(r)}{r.due && <> · <span className="task-due" data-overdue={r.overdue || undefined}>{dueText(r.due, now, tz)}</span></>}</p>
                <div className="chips" style={{ marginBlockStart: 6 }}>
                  {r.titles.slice(0, CHIPS_SHOWN).map((t, i) => <Chip key={i}>{t}</Chip>)}
                  {r.titles.length > CHIPS_SHOWN && <Chip>+{r.titles.length - CHIPS_SHOWN} <T>more</T></Chip>}
                </div>
              </div>
              <span className="actions">
                {r.docs[0] && can('finding.resolve') && <ButtonLink variant="primary" href={startHref(r.docs[0].document_id, 'shipment', '/today', r.id)}><T>Review</T></ButtonLink>}
                <ButtonLink variant={r.docs[0] && can('finding.resolve') ? 'secondary' : 'primary'} href={`/shipments/${r.id}`}><T>Open</T></ButtonLink>
              </span>
            </Card>
          ))}
        </ul>
      )}
      {h.later > 0 && (
        <p className="more-link"><Link href="/shipments">{h.later} <T>more</T> {h.later === 1 ? tr('problem is') : tr('problems are')} <T>due later than 72 hours</T></Link></p>
      )}

      <SectionHeader title={tr('Pending')} id="waiting" />
      {waits.length === 0 ? (
        <Card><EmptyState title={tr('Nothing is pending.')} icon="clock"><T>After you copy or send a message, the problem stays here until it is fixed.</T></EmptyState></Card>
      ) : (
        <ul className="task-list" aria-labelledby="waiting" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {waits.map((r) => (
            <Card as="li" key={r.id} className="waiting-row">
              <StatusPill tone="wait">{r.count}</StatusPill>
              <div>
                <b>{r.reference}</b>
                <p>{r.count === 1 ? r.latest.title : tr('{count} problems waiting. Latest: {title}', { count: r.count, title: r.latest.title })}</p>
                <p className="small">{r.latest.text}</p>
              </div>
              <span className="actions"><ButtonLink href={`/shipments/${r.id}`}><T>Open shipment</T></ButtonLink></span>
            </Card>
          ))}
        </ul>
      )}

      <SectionHeader title={tr('Completed')} id="clear-today" />
      <p className="secondary" style={{ marginBlock: '-4px 12px' }}><T>Shipments updated today with no open problems</T></p>
      <Card>
        <div className="task" style={{ gridTemplateColumns: 'auto minmax(0, 1fr)' }}>
          <IconDisc tone="ok" icon="check" />
          <b style={{ fontSize: 17 }}>{h.clearToday.length} <T>completed</T></b>
        </div>
        {h.clearToday.length > 0 ? (
          <ul className="ok-list">
            {h.clearToday.map((s) => (
              <li key={s.id}>
                <Link className="row-link" href={`/shipments/${s.id}`}>{s.reference}</Link>
                <span className="muted small"><T>Updated</T> {fmtDay(s.updated_at, tz)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="secondary" style={{ margin: 0, padding: '0 24px 20px' }}><T>No shipment has been updated and cleared today.</T></p>
        )}
      </Card>

      <p className="footnote"><Icon name="lock" size={18} /><T>MARSA never sends a message by itself. You always press Send.</T></p>
    </>
  );
}

function needRows(h: HomeData, now: Date): NeedRow[] {
  const m = new Map<string, NeedRow>();
  const row = (id: string, reference: string) => {
    let r = m.get(id);
    if (!r) { r = { id, reference, arrival: false, problems: 0, docs: [], titles: [], due: null, overdue: false, count: 0 }; m.set(id, r); }
    return r;
  };
  for (const a of h.arrivals) { const r = row(a.shipment_id, a.shipment_reference); r.arrival = true; r.titles.push(a.text); r.count++; }
  for (const p of h.problems) {
    const r = row(p.shipment_id, p.shipment_reference);
    r.problems++; r.titles.push(p.title); r.count++;
    if (p.deadline_at && (!r.due || new Date(p.deadline_at) < new Date(r.due))) r.due = p.deadline_at;
  }
  for (const d of h.documents) { const r = row(d.shipment_id, d.shipment_reference); r.docs.push(d); r.titles.push(itemWords(d).title); r.count++; }
  for (const r of m.values()) r.overdue = !!r.due && new Date(r.due).getTime() < now.getTime();
  const at = (r: NeedRow) => (r.due ? new Date(r.due).getTime() : Infinity);
  return [...m.values()].sort((a, b) => Number(b.overdue) - Number(a.overdue) || at(a) - at(b) || b.count - a.count || a.reference.localeCompare(b.reference));
}

function waitRows(h: HomeData): WaitRow[] {
  const m = new Map<string, WaitRow>();
  for (const w of h.waiting) {
    const r = m.get(w.shipment_id);
    if (!r) m.set(w.shipment_id, { id: w.shipment_id, reference: w.shipment_reference, count: 1, latest: w });
    else { r.count++; if (w.at > r.latest.at) r.latest = w; }
  }
  return [...m.values()].sort((a, b) => b.latest.at.localeCompare(a.latest.at));
}

function summary(r: NeedRow): string {
  const parts: string[] = [];
  if (r.problems) parts.push(`${r.problems} ${r.problems === 1 ? 'problem' : 'problems'}`);
  if (r.docs.length) parts.push(`${r.docs.length} ${r.docs.length === 1 ? 'document' : 'documents'} to review`);
  if (r.arrival) parts.push('arriving soon');
  return parts.join(' · ').replace(/^./, (c) => c.toUpperCase());
}

function dueText(at: string, now: Date, tz: string): string {
  const d = new Date(at);
  const date = fmtDay(d, tz);
  return d.getTime() < now.getTime() ? `Overdue since ${date}` : `Fix by ${date}`;
}
