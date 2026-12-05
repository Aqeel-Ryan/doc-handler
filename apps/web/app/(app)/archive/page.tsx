import Link from 'next/link';
import { guard } from '@/lib/guard';
import { api, getTr, lang as getLang, me as getMe } from '@/lib/api';
import { formatWhen } from '@/lib/rfq';
import { money, OUTCOME_FILTERS, OUTCOME_LABEL, reasonText, type ArchiveList, type ArchiveStats } from '@/lib/outcome';
import { Card, EmptyState, Latin, PageHead, StatusPill, type Tone } from '@/components/ui';
import { T, TD } from '@/components/T';
import { ReopenButton } from '@/components/features/outcome/ReopenButton';

const TONE: Record<string, Tone> = { won: 'ok', lost: 'neutral', expired: 'neutral', cancelled: 'neutral' };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Closed RFQs (won, lost, expired, cancelled) with filters, and the numbers read from them: win rate, why RFQs were lost, how fast quotes go out, how fast partners answer. */
export default async function ArchivePage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; from?: string; to?: string; before?: string }> }) {
  await guard('sees');   // a coordinator's own closed RFQs, or a manager's coordinators' (read only): the Owner has reports, the Admin sees no RFQ
  const sp = await searchParams;
  const status = ['won', 'lost', 'expired', 'cancelled'].includes(sp.status ?? '') ? sp.status! : '';
  const from = DAY.test(sp.from ?? '') ? sp.from! : '', to = DAY.test(sp.to ?? '') ? sp.to! : '';
  const q = (sp.q ?? '').trim().slice(0, 100);
  const qs = new URLSearchParams();
  if (status) qs.set('status', status); if (q) qs.set('q', q); if (from) qs.set('from', from); if (to) qs.set('to', to);
  const [tr, lang, me] = await Promise.all([getTr(), getLang(), getMe()]);
  const sq = new URLSearchParams(); if (from) sq.set('from', from); if (to) sq.set('to', to);
  const withBefore = new URLSearchParams(qs); if (sp.before) withBefore.set('before', sp.before);
  const [list, stats] = await Promise.all([api<ArchiveList>(`/archive?${withBefore}`), api<ArchiveStats>(`/archive/stats?${sq}`)]);
  const w = stats.winRate;
  const hours = (n: number | null) => (n == null ? '-' : tr('{n|hour}', { n }));
  return (
    <div className="page" data-testid="archive-page">
      <PageHead title={<T>Archive</T>} lead={<T>RFQs that are won, lost, expired or cancelled. Reopen one if it was a mistake.</T>} />
      <form method="get" className="controls-row" data-testid="archive-filters">
        <label className="field"><span><T>Outcome</T></span>
          <select className="input" name="status" defaultValue={status} data-testid="archive-status">{OUTCOME_FILTERS.map((o) => <option key={o.v} value={o.v}><TD>{o.label}</TD></option>)}</select>
        </label>
        <label className="field"><span><T>Search</T></span><input className="input" name="q" defaultValue={q} maxLength={100} placeholder={tr('Reference or customer')} data-testid="archive-q" /></label>
        <label className="field"><span><T>From</T></span><input className="input" type="date" name="from" defaultValue={from} /></label>
        <label className="field"><span><T>To</T></span><input className="input" type="date" name="to" defaultValue={to} /></label>
        <button type="submit" className="button primary" data-testid="archive-apply"><T>Filter</T></button>
      </form>

      <Card as="section" className="section-card" aria-labelledby="stats-h" data-testid="archive-stats">
        <h2 id="stats-h"><T>The numbers</T></h2>
        <p style={{ margin: 0 }} data-testid="stat-winrate">
          {w.decided === 0 ? <T>No RFQ was decided in this period yet.</T>
            : <T vars={{ pct: w.ratePct ?? 0, won: w.won, decided: w.decided }}>{'Win rate {pct}%: {won} won out of {decided} decided (won, lost and expired; cancelled ones are left out).'}</T>}
        </p>
        <p className="muted" style={{ margin: 0 }} data-testid="stat-counts"><T vars={{ won: w.won, lost: w.lost, expired: w.expired, cancelled: w.cancelled }}>{'Won {won}, lost {lost}, expired {expired}, cancelled {cancelled}.'}</T></p>
        <p style={{ margin: 0 }} data-testid="stat-ttq">{stats.timeToQuote.count === 0 ? <T>No quotation has been sent for an RFQ of this period yet.</T>
          : <T vars={{ avg: hours(stats.timeToQuote.avgHours), n: stats.timeToQuote.count }}>{'From the RFQ arriving to the quotation going out: {avg} on average ({n} RFQs).'}</T>}</p>
        {stats.lostReasons.length > 0 && (
          <div data-testid="stat-lost"><div className="eyebrow"><T>Why RFQs were lost</T></div>
            <ol className="plain-list">{stats.lostReasons.map((r) => <li key={r.code}>{reasonText(list.reasons, r.code, lang)}: <Latin>{r.count}</Latin></li>)}</ol></div>
        )}
        {stats.partnerResponseTimes.length > 0 && (
          <div data-testid="stat-partners"><div className="eyebrow"><T>How fast partners answer</T></div>
            <ul className="plain-list">{stats.partnerResponseTimes.map((p) => (
              <li key={p.partnerId}><Latin>{p.name}</Latin>: {p.answered === 0 ? <T vars={{ asked: p.asked }}>{'no answer yet ({asked} asked)'}</T> : <T vars={{ avg: hours(p.avgHours), answered: p.answered, asked: p.asked }}>{'{avg} on average ({answered} of {asked} answered)'}</T>}</li>
            ))}</ul></div>
        )}
      </Card>

      {list.items.length === 0 ? <EmptyState title={<T>Nothing here</T>}><T>No closed RFQ matches. Change the filters, or wait for one to close.</T></EmptyState> : (
        <Card as="section" className="section-card" aria-labelledby="rows-h">
          <h2 id="rows-h"><T>Closed RFQs</T></h2>
          <ul className="plain-list" data-testid="archive-rows">
            {list.items.map((r) => (
              <li key={r.id} className="row-wrap" data-testid={`archive-row-${r.reference}`} data-outcome={r.outcome}>
                <Link href={`/rfqs/${r.id}`} className="task-link"><Latin className="ref">{r.reference}</Latin></Link>
                <span dir="auto">{r.customer ?? ''}</span>
                {r.lane && <Latin>{r.lane}</Latin>}
                <StatusPill tone={TONE[r.outcome] ?? 'neutral'}><TD>{OUTCOME_LABEL[r.outcome] ?? r.outcome}</TD></StatusPill>
                <span className="muted small">{formatWhen(r.closedAt, lang, me.settings.timezone)}</span>
                {r.outcome === 'lost' && r.reasonCode && <span className="muted small">{reasonText(list.reasons, r.reasonCode, lang)}</span>}
                {r.sell && <b data-testid="archive-sell"><Latin>{money(r.sell.amount, r.sell.currency)}</Latin></b>}
                {r.canEdit && <ReopenButton rfqId={r.id} reference={r.reference} />}
              </li>
            ))}
          </ul>
          {list.next && <p><Link className="task-link" data-testid="archive-older" href={`/archive?${new URLSearchParams({ ...Object.fromEntries(qs), before: list.next })}`}><T>Older ones</T></Link></p>}
        </Card>
      )}
    </div>
  );
}
