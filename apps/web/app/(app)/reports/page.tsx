import { guard } from '@/lib/guard';
import { api, getTr, lang as getLang } from '@/lib/api';
import { reasonText } from '@/lib/outcome';
import { DEFINITIONS, REVIEW_KIND_WORDS, type Accuracy, type PartnerFigure, type PersonReport, type Reports } from '@/lib/reports';
import { Card, EmptyState, Latin, PageHead } from '@/components/ui';
import { T, TD } from '@/components/T';
import { DatasetExport } from '@/components/features/reports/DatasetExport';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The Owner's reports: one row per person who works RFQs, over a date range. Numbers only: no RFQ, no customer, no price of any one RFQ, and no link into an RFQ. The Owner sees no RFQ at all.
 * The product reports figures and gives no advice on prices.
 */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  await guard('owner');
  const sp = await searchParams;
  const qs = new URLSearchParams();
  if (DAY.test(sp.from ?? '')) qs.set('from', sp.from!);
  if (DAY.test(sp.to ?? '')) qs.set('to', sp.to!);
  const [tr, lang] = await Promise.all([getTr(), getLang()]);
  const rep = await api<Reports>(`/reports?${qs}`).catch(() => null);
  const acc = await api<Accuracy>(`/reports/accuracy?${qs}`).catch(() => null);
  const hours = (n: number | null) => (n == null ? '-' : tr('{n|hour}', { n }));
  const pct = (n: number | null) => (n == null ? '-' : `${n}%`);
  const two = (working: number | null, calendar: number | null) => (<><div><T vars={{ h: hours(working) }}>{'Working: {h}'}</T></div><div><T vars={{ h: hours(calendar) }}>{'Calendar: {h}'}</T></div></>);
  const partner = (p: PartnerFigure) => (p.asked === 0 ? '-' : <><div>{tr('{replied} of {asked} answered ({pct})', { replied: p.replied, asked: p.asked, pct: pct(p.replyRatePct) })}</div>{two(p.medianHours, p.medianCalendarHours)}</>);
  const reasons = (p: PersonReport) => (p.lostReasons.length ? p.lostReasons.map((r) => `${reasonText(rep?.reasons ?? [], r.code, lang) ?? r.code}: ${r.count}`).join(' · ') : '-');
  const row = (p: PersonReport, total = false) => (
    <tr key={p.id ?? 'all'} data-testid={total ? 'report-total' : 'report-person'} data-id={p.id ?? ''}>
      <th scope="row" dir="auto">{total ? <T>The whole company</T> : <>{p.name}{!p.active && <> (<T>no longer active</T>)</>}</>}</th>
      <td><Latin>{p.handled}</Latin></td>
      <td data-testid="report-time">{p.timeToQuote.count === 0 ? '-' : <>{two(p.timeToQuote.medianHours, p.timeToQuote.medianCalendarHours)}<div className="muted small"><T vars={{ n: p.timeToQuote.count }}>{'of {n} RFQs'}</T></div></>}</td>
      <td data-testid="report-win">{p.win.decided === 0 ? '-' : <T vars={{ pct: pct(p.win.ratePct), won: p.win.won, decided: p.win.decided }}>{'{pct} ({won} of {decided})'}</T>}</td>
      <td data-testid="report-lost" dir="auto">{reasons(p)}</td>
      <td data-testid="report-markup">{p.markup.count === 0 ? '-' : <T vars={{ pct: pct(p.markup.averagePct), n: p.markup.count, below: p.markup.belowMinimum }}>{'{pct} on {n} sent, {below} below the minimum'}</T>}</td>
      <td data-testid="report-partner">{partner(p.partnerResponse)}</td>
      <td data-testid="report-sanctions">{p.sanctions.cleared + p.sanctions.confirmed === 0 ? '-' : <T vars={{ c: p.sanctions.cleared, f: p.sanctions.confirmed }}>{'{c} cleared, {f} confirmed'}</T>}</td>
    </tr>
  );
  return (
    <div className="page" data-testid="reports-page">
      <PageHead title={<T>Reports</T>} lead={<T>How each person is doing: numbers only, never a customer or an RFQ.</T>} />
      <form method="get" className="controls-row" data-testid="reports-range">
        <label className="field"><span><T>From</T></span><input className="input" type="date" name="from" defaultValue={rep?.range.from ?? ''} data-testid="reports-from" /></label>
        <label className="field"><span><T>To</T></span><input className="input" type="date" name="to" defaultValue={rep?.range.to ?? ''} data-testid="reports-to" /></label>
        <button type="submit" className="button primary" data-testid="reports-apply"><T>Show</T></button>
      </form>
      {!rep && <Card><EmptyState title={<T>These dates could not be used. Give the first and last day, at most a year apart.</T>} icon="inbox" /></Card>}
      {rep && rep.people.length === 0 && <Card><EmptyState title={<T>Nobody works RFQs yet.</T>} icon="inbox" /></Card>}
      {rep && rep.people.length > 0 && (
        <div className="data-table table-wrap">
          <table aria-label={tr('People report')} data-testid="reports-table">
            <thead><tr>
              <th scope="col"><T>Person</T></th><th scope="col"><T>RFQs handled</T></th><th scope="col"><T>Time to quote (median)</T></th>
              <th scope="col"><T>Win rate</T></th><th scope="col"><T>Lost reasons</T></th><th scope="col"><T>Markup on sent quotations</T></th><th scope="col"><T>Freight partners’ answers</T></th><th scope="col"><T>Sanctions matches decided</T></th>
            </tr></thead>
            <tbody>{rep.people.map((p) => row(p))}{row(rep.total, true)}</tbody>
          </table>
        </div>
      )}
      {rep && (
        <Card as="section" className="section-card" aria-labelledby="sanctions-h" data-testid="reports-sanctions">
          <h2 id="sanctions-h"><T>Sanctions matches in this period</T></h2>
          <ul className="plain-list">
            <li data-testid="reports-sanctions-opened"><T vars={{ n: rep.sanctions.opened }}>{'Opened: {n}'}</T></li>
            <li data-testid="reports-sanctions-cleared"><T vars={{ n: rep.sanctions.cleared }}>{'Cleared (not the same party): {n}'}</T></li>
            <li data-testid="reports-sanctions-confirmed"><T vars={{ n: rep.sanctions.confirmed }}>{'Confirmed: {n}'}</T></li>
          </ul>
        </Card>
      )}
      {rep && rep.partners.length > 0 && (
        <Card as="section" className="section-card" aria-labelledby="partners-h">
          <h2 id="partners-h"><T>By freight partner</T></h2>
          <div className="data-table table-wrap">
            <table aria-label={tr('By freight partner')} data-testid="reports-partners">
              <thead><tr><th scope="col"><T>Partner</T></th><th scope="col"><T>Asked</T></th><th scope="col"><T>Answered</T></th><th scope="col"><T>Answer rate</T></th><th scope="col"><T>Median working hours to the first answer</T></th><th scope="col"><T>Median calendar hours to the first answer</T></th></tr></thead>
              <tbody>{rep.partners.map((p) => (
                <tr key={p.name} data-testid="report-partner-row"><th scope="row" dir="auto">{p.name}</th><td><Latin>{p.asked}</Latin></td><td><Latin>{p.replied}</Latin></td><td><Latin>{pct(p.replyRatePct)}</Latin></td><td><Latin>{hours(p.medianHours)}</Latin></td><td data-testid="report-partner-calendar"><Latin>{hours(p.medianCalendarHours)}</Latin></td></tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
      )}
      {acc && (
        <Card as="section" className="section-card" aria-labelledby="accuracy-h" data-testid="reports-accuracy">
          <h2 id="accuracy-h"><T>How right Spot's own answers were</T></h2>
          <p className="muted"><T>Each row counts a person confirming or correcting what Spot answered. A value Spot showed as recommended and you accepted is counted on its own and never as an agreement.</T></p>
          {acc.rows.length === 0 ? <p data-testid="accuracy-empty"><T>No reviews in this period.</T></p> : (
            <div className="data-table table-wrap">
              <table aria-label={tr('Review accuracy')} data-testid="accuracy-table">
                <thead><tr><th scope="col"><T>Kind of review</T></th><th scope="col"><T>Reviews</T></th><th scope="col"><T>Spot had an answer</T></th><th scope="col"><T>Agreed</T></th><th scope="col"><T>Corrected</T></th><th scope="col"><T>Answered without a click</T></th><th scope="col"><T>Accepted as recommended</T></th><th scope="col"><T>Highest error rate (95% sure)</T></th></tr></thead>
                <tbody>{acc.rows.map((r) => (
                  <tr key={r.kind} data-testid="accuracy-row" data-kind={r.kind}>
                    <th scope="row"><TD>{REVIEW_KIND_WORDS[r.kind] ?? r.kind}</TD></th><td><Latin>{r.reviews}</Latin></td><td><Latin>{r.withSystemAnswer}</Latin></td>
                    <td><Latin>{r.agreedSeen + r.agreedUnseen}</Latin></td><td><Latin>{r.corrected}</Latin></td><td data-testid="accuracy-auto"><Latin>{r.carried + r.matched + r.customerAnswered + r.copied}</Latin></td><td data-testid="accuracy-accepted"><Latin>{r.acceptedAsShown ?? 0}</Latin></td><td><Latin>{r.upperBound95 == null ? '-' : `${(r.upperBound95 * 100).toFixed(1)}%`}</Latin></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      <DatasetExport />
      <Card as="section" className="section-card" aria-labelledby="defs-h" data-testid="reports-definitions">
        <h2 id="defs-h"><T>What each figure means</T></h2>
        <ul className="plain-list">{DEFINITIONS.map((d) => <li key={d.key}><TD>{d.text}</TD></li>)}</ul>
      </Card>
    </div>
  );
}
