import Link from 'next/link';
import { getTr, lang as getLang } from '@/lib/api';
import { uiText } from '@/lib/tr';
import { flagOf } from '@/lib/flags';
import { T, TD } from '@/components/T';
import { BarChart, LineChart, type Point } from '@/components/features/insights/Charts';

export interface Overview {
  headline: { draftsUsed: { value: number | null; delta: number | null }; timeToQuote: { value: number | null; delta: number | null }; openJobs: { value: number; idle: number }; newJobs: { value: number; delta: number | null } };
  quotes: { requestsWeek: number; acceptedPct: number | null; timeToQuote: number | null; trend: Point[] };
  bookings: { newWeek: number; changes: number; inTransit: number; trend: Point[] };
  customs: { declarationsWeek: number; handedWeek: number; askedWeek: number; trend: Point[] };
  booked: { median: number | null; trend: Point[] };
  drafts: { trend: Point[] };
  rankings: { modes: Rank[]; origins: Rank[]; departments: Rank[]; customers: Rank[]; asks: Rank[] };
  commonTasks: Array<Rank & { code: string | null; params: Record<string, string> | null }>; activity: Array<{ at: string; summary: string; href: string }>; weeks: number[];
}
interface Rank { label: string; n: number }
/** Labels that come from the data (the questions customers are asked, tasks) and that the table knows in Arabic; any other label is shown as it is. */
export const KNOWN_LABELS = [uiText('FCL or LCL')];

const MODE: Record<string, string> = { FCL: uiText('Sea FCL'), LCL: uiText('Sea LCL'), AIR: uiText('Air'), FTL: uiText('Road FTL'), LTL: uiText('Road LTL') };
const DEPT: Record<string, string> = { sales: uiText('Sales'), documentation: uiText('Documentation'), operations: uiText('Operations'), customs: uiText('Customs'), transport: uiText('Transport'), accounts: uiText('Accounts') };
const hours = (n: number) => (n < 1 ? `${Math.max(1, Math.round(n * 60))} min` : n < 10 ? `${n.toFixed(1)} h` : `${Math.round(n)} h`);
const pct = (n: number) => `${Math.round(n)}%`;
const count = (n: number) => String(Math.round(n));
const stamp = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function Delta({ value, good, unit = '', zero }: { value: number | null; good: 'up' | 'down'; unit?: string; zero?: string }) {
  if (value == null) return <small className="in-delta" data-flat><T>no change data yet</T></small>;
  const up = value > 0, flat = value === 0;
  const fine = flat ? null : (up ? good === 'up' : good === 'down');
  return <small className="in-delta" data-good={fine === true ? '' : undefined} data-bad={fine === false ? '' : undefined}>{flat ? (zero ?? '±0') : `${up ? '▲' : '▼'} ${up ? '+' : '−'}${Math.abs(value)}${unit}`} <T>vs last week</T></small>;
}
function Fig({ value, label }: { value: string; label: string }) {
  return <div className="in-fig"><b>{value}</b><span><TD>{label}</TD></span></div>;
}
function Ranking({ title, note, rows, name, flag }: { title: string; note: string; rows: Rank[]; name?: (l: string) => ReactLike; flag?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <section className="in-card"><h2><TD>{title}</TD></h2><p className="muted small"><TD>{note}</TD></p>
      {rows.length === 0 ? <p className="muted"><T>No data yet</T></p> : (
        <ol className="in-rank">{rows.map((r) => <li key={r.label}><span dir="auto">{flag && <i aria-hidden>{flagOf(r.label)}</i>}{name ? name(r.label) : <TD>{r.label}</TD>}</span><span className="in-bar-h" aria-hidden><i style={{ inlineSize: `${(r.n / max) * 100}%` }} /></span><b>{r.n}</b></li>)}</ol>
      )}
    </section>
  );
}
type ReactLike = string | React.ReactNode;

/** The Insights dashboard for the Owner and Managers: the figures now, six weeks of trend, what is ranked highest in the last 30 days, and what happened lately. */
export async function Dashboard({ o }: { o: Overview }) {
  const tr = await getTr();
  const l = await getLang();
  const region = new Intl.DisplayNames([l], { type: 'region' });
  const h = o.headline;
  return (
    <div className="in">
      <header className="in-head">
        <div><h1><T>Insights</T></h1><p className="muted"><T>How it is going: key figures now, the trend over the last six weeks.</T></p></div>
        <Link className="button" href="/insights?report=jobs"><T>Detailed reports</T></Link>
      </header>
      <div className="in-wrap">
        <div className="in-main">
          <div className="in-kpis">
            <section className="in-card in-hero"><b>{h.draftsUsed.value == null ? '—' : pct(h.draftsUsed.value)}</b><span><T>of the assistant&apos;s drafts were sent</T></span><Delta value={h.draftsUsed.delta} good="up" unit=" pt" /></section>
            <section className="in-card in-hero"><b>{h.timeToQuote.value == null ? '—' : hours(h.timeToQuote.value)}</b><span><T>from request to quote (median)</T></span><Delta value={h.timeToQuote.delta} good="down" unit=" h" /></section>
            <section className="in-card in-hero"><b>{h.openJobs.value}</b><span><T>jobs open now</T></span><small className="in-delta" data-flat>{h.openJobs.idle} <T>idle for over 7 days</T></small></section>
            <section className="in-card in-hero"><b>{h.newJobs.value}</b><span><T>new jobs this week</T></span><Delta value={h.newJobs.delta} good="up" /></section>
          </div>

          <div className="in-grid3">
            <section className="in-card"><h2><T>Quotes</T></h2>
              <div className="in-figs"><Fig value={count(o.quotes.requestsWeek)} label={uiText('requests this week')} /><Fig value={o.quotes.acceptedPct == null ? '—' : pct(o.quotes.acceptedPct)} label={uiText('of decided quotes accepted')} /><Fig value={o.quotes.timeToQuote == null ? '—' : hours(o.quotes.timeToQuote)} label={uiText('to quote (median)')} /></div>
              <h3><T>Time to quote</T></h3><LineChart points={o.quotes.trend} unit="hours" label={tr('Time to quote')} /></section>
            <section className="in-card"><h2><T>Bookings</T></h2>
              <div className="in-figs"><Fig value={count(o.bookings.newWeek)} label={uiText('new bookings this week')} /><Fig value={count(o.bookings.changes)} label={uiText('changes from carriers')} /><Fig value={count(o.bookings.inTransit)} label={uiText('in transit now')} /></div>
              <h3><T>New bookings per week</T></h3><BarChart points={o.bookings.trend} unit="count" label={tr('New bookings per week')} /></section>
            <section className="in-card"><h2><T>Customs</T></h2>
              <div className="in-figs"><Fig value={count(o.customs.declarationsWeek)} label={uiText('declarations this week')} /><Fig value={count(o.customs.handedWeek)} label={uiText('jobs handed to customs')} /><Fig value={count(o.customs.askedWeek)} label={uiText('times asking the customer')} /></div>
              <h3><T>Jobs handed to customs per week</T></h3><BarChart points={o.customs.trend} unit="count" label={tr('Jobs handed to customs per week')} /></section>

            <section className="in-card"><h2><T>From booking to booked</T></h2><p className="muted small"><T>median per booking, hours</T></p>
              <LineChart points={o.booked.trend} unit="hours" label={tr('From booking to booked')} /></section>
            <Ranking title={uiText('Mode')} note={uiText('jobs, last 30 days')} rows={o.rankings.modes} name={(k) => (MODE[k] ? <TD>{MODE[k]}</TD> : k)} />
            <Ranking title={uiText('Origin')} note={uiText('top 6, last 30 days')} rows={o.rankings.origins} name={(k) => { try { return region.of(k.toUpperCase()) ?? k; } catch { return k; } }} flag />

            <Ranking title={uiText('Departments')} note={uiText('open jobs now')} rows={o.rankings.departments} name={(k) => (DEPT[k] ? <TD>{DEPT[k]}</TD> : k)} />
            <Ranking title={uiText('Customers')} note={uiText('most jobs, last 30 days')} rows={o.rankings.customers} />
            <Ranking title={uiText('Why ask the customer')} note={uiText('details asked for, last 30 days')} rows={o.rankings.asks} name={(k) => <TD>{k}</TD>} />
          </div>
        </div>

        <aside className="in-side">
          <section className="in-card"><h2><T>Assistant: drafts sent</T></h2><p className="muted small"><T>share of drafts sent, per week</T></p>
            <LineChart points={o.drafts.trend} unit="pct" label={tr('Assistant: drafts sent')} /></section>
          <section className="in-card"><h2><T>Most common tasks</T></h2><p className="muted small"><T>open now</T></p>
            {o.commonTasks.length === 0 ? <p className="muted"><T>No data yet</T></p> : (() => { const max = Math.max(1, ...o.commonTasks.map((r) => r.n)); return <ol className="in-rank">{o.commonTasks.map((r) => <li key={r.label}><span dir="auto">{r.code ? <TD vars={r.params ?? undefined}>{r.code}</TD> : <TD>{r.label}</TD>}</span><span className="in-bar-h" aria-hidden><i style={{ inlineSize: `${(r.n / max) * 100}%` }} /></span><b>{r.n}</b></li>)}</ol>; })()}</section>
          <section className="in-card"><h2><T>Activity</T></h2>
            {o.activity.length === 0 ? <p className="muted"><T>Nothing has happened yet.</T></p> : <ol className="in-feed">{o.activity.map((a, i) => <li key={i}><time>{stamp(a.at)}</time><Link href={a.href} dir="auto">{a.summary}</Link></li>)}</ol>}</section>
        </aside>
      </div>
    </div>
  );
}
