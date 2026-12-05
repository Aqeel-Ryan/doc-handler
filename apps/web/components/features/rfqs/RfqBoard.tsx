'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { hueOf, howArrivedText, initials, laneParts, modeView, statusTone } from '@/lib/rfq';
import type { RfqItem } from '@/lib/types';
import { uiText } from '@/lib/tr';
import { EmptyState, Icon, Latin, StatusPill } from '@/components/ui';
import { T, TD, useTr, useTrD } from '@/components/T';

type SortKey = 'default' | 'status' | 'who';
const SORTS: Array<{ value: SortKey; label: string }> = [
  { value: 'default', label: uiText('Newest first') }, { value: 'status', label: uiText('Status') }, { value: 'who', label: uiText('Who') },
];
const TONE_ORDER = { need: 0, wait: 1, ok: 2, neutral: 3 } as const;

/** The board: Request, Customer, Lane, Status, Who, Arrived. Filter and sort work on the rows the API sent; Claim calls the API and says plainly when someone else was first. Under 760px rows are cards. */
export function RfqBoard({ items }: { items: RfqItem[] }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [panel, setPanel] = useState<null | 'filter' | 'sort'>(null);
  const [text, setText] = useState('');
  const [mode, setMode] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState<SortKey>('default');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set());

  const statuses = useMemo(() => [...new Set(items.map((i) => i.status))], [items]);
  const modes = useMemo(() => [...new Set(items.map((i) => i.mode).filter((m): m is string => !!m))], [items]);
  const shown = useMemo(() => {
    const t = text.trim().toLowerCase();
    const rows = items.filter((i) => !gone.has(i.id)
      && (!mode || i.mode === mode) && (!status || i.status === status)
      && (!t || [i.reference, i.customer, i.lane, i.assignee].some((x) => (x ?? '').toLowerCase().includes(t))));
    if (sort === 'status') rows.sort((a, b) => TONE_ORDER[statusTone(a.statusTone)] - TONE_ORDER[statusTone(b.statusTone)]);
    if (sort === 'who') rows.sort((a, b) => (a.assignee ?? '￿').localeCompare(b.assignee ?? '￿'));
    return rows;
  }, [items, text, mode, status, sort, gone]);
  const filtering = !!(text || mode || status);

  async function claim(id: string) {
    setBusy(id); setErr(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(id)}/claim`, json('POST')).catch(() => null);
    setBusy(null);
    if (r && r.status === 409) { setErr(tr('Someone else claimed that RFQ a moment ago. It is theirs now.')); router.refresh(); return; }
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    setGone((g) => new Set(g).add(id));
    router.refresh();
  }

  return (
    <div className="stack" data-testid="board">
      <div className="board-tools">
        <button type="button" className="icon-button" aria-label={tr('Filter')} aria-expanded={panel === 'filter'} onClick={() => setPanel(panel === 'filter' ? null : 'filter')}>
          <Icon name="filter" />{filtering && <i className="dot-badge" aria-hidden />}
        </button>
        <button type="button" className="icon-button" aria-label={tr('Sort')} aria-expanded={panel === 'sort'} onClick={() => setPanel(panel === 'sort' ? null : 'sort')}>
          <Icon name="sort" />{sort !== 'default' && <i className="dot-badge" aria-hidden />}
        </button>
      </div>
      {panel === 'filter' && (
        <div className="card card-pad inline-form" data-testid="filter-panel">
          <label className="field"><span><T>Search</T></span><input className="input" name="boardSearch" dir="auto" value={text} onChange={(e) => setText(e.target.value)} placeholder={tr('Reference, customer or lane')} /></label>
          <label className="field"><span><T>Mode</T></span>
            <select className="input" name="boardMode" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="">{tr('Any mode')}</option>
              {modes.map((m) => <option key={m} value={m}>{(() => { const v = modeView(m); return v?.known ? trd(v.label) : m; })()}</option>)}
            </select>
          </label>
          <label className="field"><span><T>Status</T></span>
            <select className="input" name="boardStatus" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{tr('Any status')}</option>
              {statuses.map((s) => <option key={s} value={s}>{trd(s)}</option>)}
            </select>
          </label>
          {filtering && <button type="button" className="button" onClick={() => { setText(''); setMode(''); setStatus(''); }}><T>Clear filters</T></button>}
        </div>
      )}
      {panel === 'sort' && (
        <div className="card card-pad" data-testid="sort-panel">
          <div className="seg-group" role="group" aria-label={tr('Sort by')}>
            {SORTS.map((s) => <button key={s.value} type="button" className="seg-btn" aria-pressed={sort === s.value} onClick={() => setSort(s.value)}><TD>{s.label}</TD></button>)}
          </div>
        </div>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}

      {items.length === 0 ? (
        <div className="card" data-testid="board-empty"><EmptyState title={<T>No RFQs here yet.</T>} icon="inbox"><p style={{ margin: 0, maxInlineSize: '60ch' }}><T>A request in the common mailbox, a coordinator's mailbox or the New RFQ form becomes one here.</T></p></EmptyState></div>
      ) : shown.length === 0 ? (
        <div className="card"><EmptyState title={<T>No RFQ matches this view.</T>} icon="search"><button type="button" className="button" onClick={() => { setText(''); setMode(''); setStatus(''); }}><T>Clear filters</T></button></EmptyState></div>
      ) : (
        <div className="data-table">
          <div className="table-wrap">
            <table className="stack-table" data-testid="board-table">
              <thead><tr><th><T>Request</T></th><th><T>Customer</T></th><th><T>Lane</T></th><th><T>Status</T></th><th><T>Who</T></th><th><T>Arrived</T></th></tr></thead>
              <tbody>
                {shown.map((r) => {
                  const m = modeView(r.mode);
                  const arrived = howArrivedText(r.howArrived);
                  const parts = laneParts(r.lane);
                  return (
                    <tr key={r.id} data-testid="board-row">
                      <td>
                        <Link href={`/rfqs/${r.id}`} className="row-link ref"><Latin>{r.reference}</Latin></Link>
                        {r.imageUnconfirmed && <div><span className="chip flag-chip" data-testid="image-unconfirmed-marker"><Icon name="alert" size={14} /><T>Image read: confirm</T></span></div>}
                        {r.waitingForMyApproval && <div><span className="chip flag-chip" data-testid="waiting-approval-marker"><Icon name="clock" size={14} /><T>Waiting for your approval</T></span></div>}
                        {r.reviewOpen && <div><span className="chip flag-chip" data-testid="review-open-marker"><Icon name="alert" size={14} /><T>Review open</T></span></div>}
                        {m && <div className="muted small mode-line"><Icon name={m.icon} size={16} />{m.known ? <TD>{m.label}</TD> : <span>{m.label}</span>}</div>}
                      </td>
                      <td data-label={tr('Customer')}><Latin>{r.customer ?? ''}</Latin></td>
                      <td data-label={tr('Lane')} className="lane-cell">
                        {parts.map((p, i) => (
                          <span key={i} className="lane-part">
                            {i > 0 && <Icon name="arrow" size={14} />}
                            <Latin>{p.text}</Latin>{!p.confirmed && <span className="chip"><T>to confirm</T></span>}
                          </span>
                        ))}
                      </td>
                      <td data-label={tr('Status')}><StatusPill tone={statusTone(r.statusTone)}><TD>{r.status}</TD></StatusPill></td>
                      <td data-label={tr('Who')}>
                        {r.assignee ? <span className="who-cell"><span className="avatar sm" style={{ background: `hsl(${hueOf(r.assignee)} 42% 36%)` }} aria-hidden>{initials(r.assignee)}</span><span dir="auto">{r.assignee}</span></span>
                          : r.canClaim ? (
                            <button type="button" className="button small" disabled={busy === r.id} onClick={() => void claim(r.id)}><Icon name="check" size={16} /><T>Claim</T></button>
                          ) : <span className="muted"><T>Unassigned</T></span>}
                      </td>
                      <td data-label={tr('Arrived')} className="small">{arrived ? (arrived.plain ? <span>{arrived.text}</span> : <TD vars={arrived.vars}>{arrived.text}</TD>) : <span className="muted">-</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
