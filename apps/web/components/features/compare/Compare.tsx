'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { coverageBody, coverageWords, COMPONENT_WORDS, routingWords, UNPRICED_WORDS, type CompareLane, type CompareOption, type Comparison, type CoverageAnswer, type MarginPreview } from '@/lib/compare';
import { ReasonText } from './ReasonText';
import { placeKindOf } from '@/lib/rfq';
import { CoverageDialog } from './CoverageDialog';
import { money } from '@/lib/sourcing';
import { Card, Icon, Latin, StatusPill } from '@/components/ui';
import { T, TD, useLang, useTr, useTrD } from '@/components/T';
import { dayWords, rateText } from '@/lib/fx';
import { MarkupLine } from './MarkupNote';
import { SheetSource } from '@/components/features/rates/SheetSource';

const COMPONENTS = ['origin', 'freight', 'destination'] as const;

/** "Compare and choose": every partner price side by side, in the company's currency, with what is priced and what is missing. The suggestion is only a tick. */
export function Compare({ rfqId, canEdit, comparison, margin }: { rfqId: string; canEdit: boolean; comparison: Comparison; margin: MarginPreview | null }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const c = comparison;
  const has = c.options.length > 0;

  async function call(path: string, body?: unknown): Promise<boolean> {
    setBusy(path); setErr(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/compare/${path}`, json('POST', body ?? {})).catch(() => null);
    setBusy(null);
    if (!r) { setErr(tr('The service is not answering. Try again in a moment.')); return false; }
    if (!r.ok) { setErr(await errorText(r)); return false; }
    router.refresh();
    return true;
  }

  const parts = c.needed.needs.map((n) => trd(COMPONENT_WORDS[n] ?? n)).join(', ');
  const assumption = c.needed.assumption
    ? c.needed.assumption.startsWith('The RFQ does not say') ? tr('The RFQ does not say whether our customer is the buyer or the seller, so the buyer is assumed (an import).')
      : c.needed.assumption.startsWith('Spot has no rule') ? tr('Spot has no rule for the Incoterm {term}, so the prices are compared on the freight only.', { term: c.incoterm ?? '' })
        : tr('The RFQ has no Incoterm, so the prices are compared on the freight only.')
    : null;
  const chosen = c.options.find((o) => o.chosen) ?? null;

  return (
    <Card as="section" className="section-card" aria-labelledby="cmp-h" data-testid="compare">
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <h2 id="cmp-h"><T>Compare and choose</T></h2>
        {chosen && <StatusPill tone="ok" icon="check"><T>An option is chosen</T></StatusPill>}
        {!chosen && has && <StatusPill tone="wait" icon="clock"><T>Choose an option</T></StatusPill>}
      </div>
      {(c.openReviews ?? []).map((v) => (
        <div key={v.id} className="notice" style={{ margin: 0 }} data-testid="open-review" data-kind={v.kind} role="status">
          <b><Icon name="alert" size={16} /> <T>A second-lane review is open</T>.</b>
          {v.evidence && <div className="small" data-testid="open-review-evidence" dir="auto">“{v.evidence}”</div>}
          {v.placeName && <div className="small" data-testid="open-review-place"><T>The rate stops at</T> <span dir="auto">{v.placeName}</span> <Latin>({v.place})</Latin></div>}
          <div className="small muted"><T>Answer it in the second-lane review above, near the lanes.</T></div>
        </div>
      ))}
      <p className="note-box" data-testid="compare-tick-note"><Icon name="info" /><span><T>The suggestion is only a tick: you choose.</T></span></p>
      {(c.lanes ?? []).length > 1 && (
        <p style={{ margin: 0 }} data-testid="compare-lanes">
          {(c.lanes ?? []).map((l, i) => <span key={l.seq}>{i > 0 && ' · '}<b><T vars={{ n: l.seq }}>{'Lane {n}'}</T></b>: <span dir="auto">{l.origin} → {l.destination}</span></span>)}
        </p>
      )}
      <p style={{ margin: 0 }} data-testid="compare-basis">
        <b><T>Compared on</T>:</b> {c.incoterm && <Latin>{c.incoterm}</Latin>}{c.incoterm && c.customerRole === 'buyer' && <>, <T>our customer is the buyer</T>: </>}{c.incoterm && c.customerRole === 'seller' && <>, <T>our customer is the seller</T>: </>}{!(c.incoterm && c.customerRole) && ' '}{parts || <T>nothing of transport</T>}.
      </p>
      {assumption && <p className="notice" style={{ margin: 0 }} data-testid="compare-assumption" role="status">{assumption}</p>}
      {c.needed.warning && <p className="notice" style={{ margin: 0 }} role="status"><T vars={{ term: c.incoterm ?? '' }}>{'{term} is a sea term, and this RFQ is not by sea: consider FCA, CPT or CIP.'}</T></p>}
      {c.needed.askWhatToPrice && <p className="notice" style={{ margin: 0 }} role="status"><T>Under EXW the seller has nothing of transport to pay: ask the customer what they want priced.</T></p>}
      {c.newerQuotes > 0 && <p className="notice" style={{ margin: 0 }} data-testid="compare-newer" role="status"><T vars={{ n: c.newerQuotes }}>{'{n} new price(s) arrived since the last comparison: compare again.'}</T></p>}
      {c.notes.map((n) => <p key={n.code} className="notice" style={{ margin: 0 }} data-testid={`compare-note-${n.code}`} role="status"><ReasonText r={n} /></p>)}

      {canEdit && !c.quotationSent && (
        <div>
          <button type="button" className="button primary" data-testid="compare-run" disabled={busy !== null} onClick={() => void call('run')}><Icon name="table" /><T>Compare the prices</T></button>
        </div>
      )}
      {c.quotationSent && <p className="muted" style={{ margin: 0 }} data-testid="compare-sent"><T>A quotation was already sent, so the choice is closed.</T></p>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }} data-testid="compare-error">{err}</p>}

      {!has ? <p className="muted" style={{ margin: 0 }} data-testid="compare-empty"><T>Nothing is compared yet. Press “Compare the prices” once partner prices are in.</T></p> : (
        <div className="table-wrap">
          <table className="stack-table" data-testid="compare-table">
            <thead><tr><th><T>Partner</T></th><th><T>Price</T></th><th><T>What is priced</T></th><th><T>Transit time</T></th><th><T>Valid until</T></th><th><T>Route</T></th><th><T>Where the price stops</T></th><th><T>Notes</T></th><th><span className="visually-hidden"><T>Actions</T></span></th></tr></thead>
            <tbody>{c.options.map((o) => <Row key={o.id} o={o} lanes={c.lanes ?? []} canEdit={canEdit} locked={c.quotationSent} busy={busy !== null} kind={placeKindOf(c.mode as Parameters<typeof placeKindOf>[0])} onChoose={(acknowledgedReasons, coverage) => call('choose', { optionId: o.id, acknowledgedReasons, ...(coverage ? { coverage } : {}) })} ack={o.chosen ? c.acknowledgement : null} />)}</tbody>
          </table>
        </div>
      )}

      {chosen && margin && <MarginBox margin={margin} />}
    </Card>
  );
}

function Row({ o, lanes, canEdit, locked, busy, kind, onChoose, ack }: { o: CompareOption; lanes: CompareLane[]; canEdit: boolean; locked: boolean; busy: boolean; kind: ReturnType<typeof placeKindOf>; onChoose: (acknowledged: string[], coverage?: CoverageAnswer | CoverageAnswer[]) => Promise<boolean>; ack: Comparison['acknowledgement'] }) {
  const tr = useTr();
  const lang = useLang();
  const trd = useTrD();
  const route = routingWords(o);
  const cover = coverageWords(o.coverage);
  const [asking, setAsking] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [answers, setAnswers] = useState<CoverageAnswer[]>([]);
  // one question, or (two lanes) one for each quote that does not say where its rate stops, each about the destination of the lane that quote prices
  const asks = o.coverageQuestion?.questions?.length ? o.coverageQuestion.questions : o.coverageQuestion?.needed ? [{ quoteId: '', destination: o.coverageQuestion.destination }] : [];
  const ask = asks[Math.min(answers.length, Math.max(asks.length - 1, 0))];
  const askLeg = o.legs.find((l) => l.quote_id === ask?.quoteId);
  const askKind = askLeg ? placeKindOf((lanes[(askLeg.lanes[askLeg.lanes.length - 1] ?? 1) - 1]?.mode ?? 'FCL') as Parameters<typeof placeKindOf>[0]) : kind;
  const cov = coverageBody(answers);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  // an incomplete option can be chosen once the person ticks every thing it does not price; an ineligible one, or one whose freight is unpriced, never
  const can = o.eligible && o.choosable && !locked;
  const why = o.chosen ? null : !o.eligible ? tr('Cannot be chosen: it is not eligible.') : !o.choosable ? tr('Cannot be chosen: its freight is not priced.') : locked ? tr('A quotation was already sent.') : null;
  const allTicked = o.unpriced.length > 0 && o.unpriced.every((u) => ticked.has(u.component));
  return (
    <tr data-testid="option-row" data-partner={o.partners.join(', ')} data-suggested={o.suggested ? 'yes' : 'no'} data-complete={o.complete ? 'yes' : 'no'} data-eligible={o.eligible ? 'yes' : 'no'} data-chosen={o.chosen ? 'yes' : 'no'}>
      <td data-label={tr('Partner')}>{o.sheets && o.sheets.length > 0 ? o.sheets.map((x, i) => <SheetSource key={i} name={x.name} version={x.version} lineNo={x.lineNo} />) : <Who o={o} />}</td>
      <td data-label={tr('Price')} data-testid="option-price">
        {o.price != null ? <b><Latin>{o.currency} {money(o.price)}</Latin></b> : <span className="muted"><T>Not priced</T></span>}
        {o.price != null && !o.complete && <div className="small muted"><T>only what is priced so far</T></div>}
        {(o.components.fx ?? []).map((r) => (
          <div key={`${r.base}>${r.quote}`} className="small muted" data-testid="option-fx" data-stale={r.stale ? 'yes' : 'no'} dir="auto">
            {r.entered_by
              ? tr('{from} to {to} {rate}, as of {date}, entered by {name}', { from: r.base, to: r.quote, rate: rateText(r.rate), date: dayWords(r.as_of, lang), name: r.entered_by })
              : tr('{from} to {to} {rate}, as of {date}', { from: r.base, to: r.quote, rate: rateText(r.rate), date: dayWords(r.as_of, lang) })}
          </div>
        ))}
      </td>
      <td data-label={tr('What is priced')} data-testid="option-parts">
        <ul className="plain-list">
          {COMPONENTS.map((k) => {
            const c = o.components[k];
            const label = trd(COMPONENT_WORDS[k]!);
            return (
              <li key={k} data-testid={`part-${k}`} data-state={c.state} className="small">
                {c.state === 'priced' && c.from === 'covered' ? <><Icon name="check" size={14} /> {label}: <T>covered by the typed price</T></>
                  : c.state === 'priced' || c.state === 'filled' ? <><Icon name="check" size={14} /> {label}: <Latin>{c.currency} {money(c.amount ?? 0)}</Latin>{c.from === 'tariff' && <> <span className="muted" data-testid="part-tariff">(<T>our tariff</T>)</span></>}</>
                  : c.state === 'missing' ? <><Icon name="alert" size={14} /> {label}: <b><T>missing</T></b></>
                    : <span className="muted">{label}: {c.amount != null ? <><Latin>{c.currency} {money(c.amount)}</Latin> (<T>not in the price</T>)</> : <T>not in the price</T>}</span>}
              </li>
            );
          })}
        </ul>
      </td>
      <td data-label={tr('Transit time')} data-testid="option-transit">{o.transitDays != null ? <T vars={{ n: o.transitDays }}>{'{n|day}'}</T> : <span className="muted"><T>Not stated</T></span>}
        {o.legs.length > 1 && <div className="small muted" data-testid="option-transit-legs">{o.legs.map((l, i) => <span key={l.quote_id}>{i > 0 && ' + '}{l.transit_days != null ? <T vars={{ n: l.transit_days }}>{'{n|day}'}</T> : <T>not stated</T>}</span>)}</div>}</td>
      <td data-label={tr('Valid until')} data-testid="option-valid">{o.validUntil ? <Latin>{o.validUntil}</Latin> : <span className="muted"><T>Not stated</T></span>}
        {o.legs.length > 1 && o.validUntil && <div className="small muted"><T>the earliest of the two quotes</T></div>}</td>
      <td data-label={tr('Route')} data-testid="option-routing">{o.legs.length > 1
        ? <ul className="plain-list small">{o.legs.map((l) => { const rw = routingWords({ routing: l.routing, viaPort: l.via_port }); return <li key={l.quote_id} data-testid="leg-routing"><b><T vars={{ n: l.lanes[0]! }}>{'Lane {n}'}</T></b>: <TD vars={rw.vars}>{rw.text}</TD></li>; })}</ul>
        : <TD vars={route.vars}>{route.text}</TD>}</td>
      <td data-label={tr('Where the price stops')} data-testid="option-coverage"><TD vars={cover.vars}>{cover.text}</TD></td>
      <td data-label={tr('Notes')}>
        <div className="stack" style={{ gap: 6 }}>
          {o.suggested && <div><StatusPill tone="ok" icon="check"><span data-testid="badge-suggested"><T>Suggested</T></span></StatusPill></div>}
          {!o.complete && (
            <div data-testid="badge-incomplete"><StatusPill tone="need" icon="alert"><T>Incomplete</T></StatusPill>
              <ul className="plain-list small">{o.incompleteReasons.map((r, i) => <li key={i} data-testid="incomplete-reason" data-code={r.code} dir="auto"><ReasonText r={r} /></li>)}</ul>
              {o.eligible && o.choosable && !o.chosen && <div className="small muted" data-testid="incomplete-choosable"><T>It is never suggested or ranked first, but you can choose it by acknowledging what is not priced.</T></div>}</div>
          )}
          {!o.eligible && (
            <div data-testid="badge-ineligible"><StatusPill tone="need" icon="ban"><T>Not eligible</T></StatusPill>
              <ul className="plain-list small">{o.ineligible.length ? o.ineligible.map((r, i) => <li key={i} data-testid="ineligible-reason" data-code={r.code} dir="auto"><ReasonText r={r} /></li>) : <li dir="auto">{o.ineligibleReason}</li>}</ul></div>
          )}
          {o.complete && o.eligible && !o.suggested && o.notSuggested && <div className="small muted" data-testid="not-suggested-reason" dir="auto"><ReasonText r={o.notSuggested} /></div>}
          {o.warnings.map((w, i) => (
            <div key={i} className="small" data-testid="option-warning" data-from={w.from} data-code={w.code}>
              <Icon name={w.from === 'sender' || w.code === 'fx_stale' ? 'alert' : 'info'} size={14} /> {w.from === 'compare' ? <ReasonText r={w} /> : <span dir="auto">{w.text}</span>}
            </div>
          ))}
        </div>
      </td>
      <td className="action-col" data-label={tr('Actions')}>
        {o.chosen ? (
          <div className="stack" style={{ gap: 6 }}>
            <StatusPill tone="ok" icon="check"><span data-testid="badge-chosen"><T>Chosen</T></span></StatusPill>
            {!o.complete && ack && <div className="small" data-testid="chosen-ack"><Icon name="info" size={14} /> <T>Acknowledged as not priced, and stated as not included in the quotation:</T> {ack.components.map((k, i) => <span key={k}>{i > 0 ? ', ' : ' '}{trd(UNPRICED_WORDS[k] ?? k)}</span>)}</div>}
          </div>
        ) : (
          <>
            <button type="button" className="button" data-testid="choose" disabled={!canEdit || !can || busy} title={why ?? undefined} aria-expanded={o.complete ? undefined : asking}
              onClick={() => { if (asks.length > answers.length) setDialog(true); else if (o.complete) void onChoose([], cov); else setAsking((v) => !v); }}><Icon name="check" size={16} /><T>Choose this option</T></button>
            {why && <div className="small muted" data-testid="choose-why">{why}</div>}
            {dialog && (
              <CoverageDialog key={answers.length} destination={ask?.destination ?? o.coverageQuestion.destination} kind={askKind} busy={busy} onCancel={() => { setDialog(false); setAnswers([]); }}
                onAnswer={(a) => {
                  const next = [...answers, a];
                  setAnswers(next);
                  if (next.length < asks.length) return;   // the next quote's question
                  setDialog(false);
                  if (o.complete) void onChoose([], coverageBody(next)).then((ok) => { if (!ok) setAnswers([]); }); else setAsking(true);
                }} />
            )}
            {asking && !o.complete && can && (
              <fieldset className="stack" style={{ gap: 6, marginBlockStart: 8, border: '1px solid var(--line, #d1d5db)', borderRadius: 8, padding: 10 }} data-testid="ack-panel">
                <legend className="small"><b><T>This option does not price everything</T></b></legend>
                {o.unpriced.map((u) => (
                  <label key={u.component} className="small" data-testid="ack-item" data-component={u.component} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                    <input type="checkbox" name={`ack-${u.component}`} checked={ticked.has(u.component)} onChange={(e) => setTicked((prev) => { const n = new Set(prev); if (e.target.checked) n.add(u.component); else n.delete(u.component); return n; })} />
                    <span><b>{trd(UNPRICED_WORDS[u.component] ?? u.text)}</b>. <T>I understand this is not priced and will be stated as not included</T>.</span>
                  </label>
                ))}
                <div className="row-wrap">
                  <button type="button" className="button primary" data-testid="choose-confirm" disabled={!allTicked || busy} onClick={() => void onChoose([...ticked], cov).then((ok) => { if (ok) setAsking(false); })}><Icon name="check" size={16} /><T>Choose with this acknowledgement</T></button>
                  <button type="button" className="button" onClick={() => setAsking(false)}><T>Cancel</T></button>
                </div>
              </fieldset>
            )}
          </>
        )}
      </td>
    </tr>
  );
}

/** Who prices an option: one partner (one lane), a THROUGH rate (one quote for both lanes), or one quote per lane: "Lane 1: Han River, USD 1,200 + Lane 2: Gulf Haulage, USD 400 = USD 1,600". */
function Who({ o }: { o: CompareOption }) {
  if (o.legs.length === 0) return <b dir="auto">{o.partners.join(' + ')}</b>;
  if (o.through) return <div data-testid="option-legs" data-through="yes"><StatusPill tone="neutral" icon="link"><span data-testid="badge-through"><T>Through rate</T></span></StatusPill> <b dir="auto">{o.legs[0]!.partner}</b></div>;
  return (
    <div data-testid="option-legs" data-through="no">
      {o.legs.map((l, i) => (
        <span key={l.quote_id} data-testid="option-leg">{i > 0 && ' + '}<b><T vars={{ n: l.lanes[0]! }}>{'Lane {n}'}</T></b>: <span dir="auto">{l.partner}</span>, {l.price != null ? <Latin>{o.currency} {money(l.price)}</Latin> : <T>Not priced</T>}</span>
      ))}
      {o.price != null && <> = <b><Latin>{o.currency} {money(o.price)}</Latin></b></>}
    </div>
  );
}

/** The markup on cost that is SUGGESTED for the chosen option. No control here confirms it: the markup is confirmed when the quotation is prepared. */
function MarginBox({ margin }: { margin: MarginPreview }) {
  const s = margin.suggestion;
  return (
    <div className="note-box" data-testid="margin-box" style={{ display: 'block' }}>
      <h3 style={{ margin: 0 }}><Icon name="percent" size={18} /> {s.source === 'rule' ? <T vars={{ pct: s.pct }}>{'Suggested markup on cost {pct}% (a markup rule matched)'}</T> : <T vars={{ pct: s.pct }}>{'Suggested markup on cost {pct}% (company default)'}</T>}</h3>
      {s.source === 'rule' && s.note && <p className="small muted" style={{ margin: '4px 0 0' }} dir="auto" data-testid="margin-rule-note">{s.note}</p>}
      {margin.cost && <p style={{ margin: '4px 0 0' }} data-testid="margin-cost"><T>Cost</T>: <Latin>{margin.cost.currency} {money(margin.cost.amount)}</Latin>{margin.price != null && <> · <T>At that markup the price would be</T> <b><Latin>{margin.cost.currency} {money(margin.price)}</Latin></b>.</>}</p>}
      {margin.result && margin.cost && <p className="small" style={{ margin: '4px 0 0' }} data-testid="margin-numbers"><MarkupLine r={margin.result} currency={margin.cost.currency} testId="margin-result" /></p>}
      {margin.below && margin.minimum != null && (
        <p style={{ margin: '6px 0 0' }} data-testid="margin-minimum-warning" role="status"><StatusPill tone="need" icon="alert"><T vars={{ pct: s.pct, min: margin.minimum, mode: s.mode }}>{'A markup on cost of {pct}% is below the company’s minimum of {min}% for {mode}. You can still go on.'}</T></StatusPill></p>
      )}
      <p className="small muted" style={{ margin: '6px 0 0' }}><T>This is only a suggestion. You confirm the markup on cost when you prepare the quotation.</T></p>
    </div>
  );
}
