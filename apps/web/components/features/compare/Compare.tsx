'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { coverageWords, COMPONENT_WORDS, routingWords, UNPRICED_WORDS, type CompareOption, type Comparison } from '@/lib/compare';
import { ReasonText } from './ReasonText';
import { money } from '@/lib/sourcing';
import { Card, Icon, Latin, StatusPill } from '@/components/ui';
import { InfoTip } from '@/components/ui/Notice';
import { T, TD, useLang, useTr, useTrD } from '@/components/T';
import { dayWords, rateText } from '@/lib/fx';
import { SheetSource } from '@/components/features/rates/SheetSource';
import { AssumedCurrency } from '@/components/features/sourcing/AssumedCurrency';

const COMPONENTS = ['origin', 'freight', 'destination'] as const;

/**
 * "Compare and choose" on "Review the price": every partner price side by side, in the company's currency, with what is priced and what is missing. The comparison is opened by the screen itself (POST compare/open);
 * "Compare again" rebuilds it. Lowest price is only a mark: nothing is chosen until the person picks an option (a radio, empty at the start). The pick is held by the screen and posted with the one button.
 */
export function Compare({ rfqId, canEdit, comparison, selectedId, onSelect, pickable, opening }: { rfqId: string; canEdit: boolean; comparison: Comparison; selectedId: string | null; onSelect: (o: CompareOption) => void; pickable: (o: CompareOption) => boolean; opening: boolean }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const c = comparison;
  const has = c.options.length > 0;

  async function again() {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/compare/run`, json('POST', {})).catch(() => null);
    setBusy(false);
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }

  const parts = c.needed.needs.map((n) => trd(COMPONENT_WORDS[n] ?? n)).join(', ');
  const assumption = c.needed.assumption
    ? c.needed.assumption.startsWith('The RFQ does not say') ? tr('The RFQ does not say whether our customer is the buyer or the seller, so the buyer is assumed (an import).')
      : c.needed.assumption.startsWith('Spot has no rule') ? tr('Spot has no rule for the Incoterm {term}, so the prices are compared on the freight only.', { term: c.incoterm ?? '' })
        : tr('The RFQ has no Incoterm, so the prices are compared on the freight only.')
    : null;
  const selected = c.options.find((o) => o.id === selectedId) ?? null;

  return (
    <Card as="section" className="section-card" aria-labelledby="cmp-h" data-testid="compare">
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <h2 id="cmp-h"><T>Compare and choose</T></h2>
        {selected && <StatusPill tone="ok" icon="check"><T>An option is picked</T></StatusPill>}
        {!selected && has && <StatusPill tone="wait" icon="clock"><T>Choose an option</T></StatusPill>}
      </div>
      {(c.openReviews ?? []).map((v) => (
        <div key={v.id} className="notice" style={{ margin: 0 }} data-testid="open-review" data-kind={v.kind} role="status">
          <b><Icon name="alert" size={16} /> <T>A second-lane review is open</T>.</b>
          {v.evidence && <div className="small" data-testid="open-review-evidence" dir="auto">“{v.evidence}”</div>}
          {v.placeName && <div className="small" data-testid="open-review-place"><T>The rate stops at</T> <span dir="auto">{v.placeName}</span> <Latin>({v.place})</Latin></div>}
          <div className="small muted"><T>Answer it in the second-lane review above, near the lanes.</T></div>
        </div>
      ))}
      <p className="info-line"><InfoTip testId="compare-tick-note"><T>Lowest price is only a mark: you choose.</T></InfoTip></p>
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

      {opening && <p className="muted" style={{ margin: 0 }} data-testid="compare-opening" role="status"><T>Opening the comparison…</T></p>}
      {canEdit && !c.quotationSent && (
        <div>
          <button type="button" className="button" data-testid="compare-again" disabled={busy} onClick={() => void again()}><Icon name="table" /><T>Compare again</T></button>
        </div>
      )}
      {c.quotationSent && <p className="muted" style={{ margin: 0 }} data-testid="compare-sent"><T>A quotation was already sent, so the choice is closed.</T></p>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }} data-testid="compare-error">{err}</p>}

      {!has ? <p className="muted" style={{ margin: 0 }} data-testid="compare-empty"><T>Nothing is compared yet: the comparison opens by itself once a partner price is in.</T></p> : (
        <div className="table-wrap">
          <table className="stack-table" aria-label={tr('Price comparison')} data-testid="compare-table">
            <thead><tr><th><T>Partner</T></th><th><T>Price</T></th><th><T>What is priced</T></th><th><T>Transit time</T></th><th><T>Valid until</T></th><th><T>Route</T></th><th><T>Where the price stops</T></th><th><T>Notes</T></th><th><span className="visually-hidden"><T>Actions</T></span></th></tr></thead>
            <tbody>{c.options.map((o) => <Row key={o.id} o={o} canEdit={canEdit} locked={c.quotationSent} ok={pickable(o)} selected={o.id === selectedId} onSelect={() => onSelect(o)} ack={o.chosen ? c.acknowledgement : null} />)}</tbody>
          </table>
        </div>
      )}

    </Card>
  );
}

function Row({ o, canEdit, locked, ok, selected, onSelect, ack }: { o: CompareOption; canEdit: boolean; locked: boolean; ok: boolean; selected: boolean; onSelect: () => void; ack: Comparison['acknowledgement'] }) {
  const tr = useTr();
  const lang = useLang();
  const trd = useTrD();
  const route = routingWords(o);
  const cover = coverageWords(o.coverage);
  const why = o.chosen ? null : !o.eligible && !ok ? tr('Cannot be chosen: it is not eligible.') : !o.choosable && !ok ? tr('Cannot be chosen: its freight is not priced.') : locked ? tr('A quotation was already sent.') : null;
  return (
    <tr data-testid="option-row" data-partner={o.partners.join(', ')} data-suggested={o.suggested ? 'yes' : 'no'} data-complete={o.complete ? 'yes' : 'no'} data-eligible={o.eligible ? 'yes' : 'no'} data-chosen={o.chosen ? 'yes' : 'no'} data-selected={selected ? 'yes' : 'no'}>
      <td data-label={tr('Partner')}>{o.sheets && o.sheets.length > 0 ? o.sheets.map((x, i) => <SheetSource key={i} name={x.name} version={x.version} lineNo={x.lineNo} />) : <Who o={o} />}</td>
      <td data-label={tr('Price')} data-testid="option-price">
        {o.price != null ? <b><Latin>{o.currency} {money(o.price)}</Latin></b> : <span className="muted"><T>Not priced</T></span>}
        {(o.currencyAssumed ?? []).map((x) => <div key={`${x.currency}|${x.from}`} className="small muted" data-testid="option-currency-assumed"><Latin>{x.currency}</Latin><AssumedCurrency from={x.from} currency={x.currency} /></div>)}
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
                  : c.state === 'priced' && c.from === 'reaches' ? <><Icon name="check" size={14} /> {label}: <span data-testid="part-reaches"><T>covered by the partner’s price (it reaches the destination)</T></span></>
                  : c.state === 'priced' || c.state === 'filled' ? <><Icon name="check" size={14} /> {label}: <Latin>{c.currency} {money(c.amount ?? 0)}</Latin>{c.from === 'tariff' && <> <span className="muted" data-testid="part-tariff">(<T>our tariff</T>)</span></>}{!!c.join && <div className="muted" data-testid="part-join"><T vars={{ amount: `${c.currency} ${money(c.join)}` }}>{'Includes {amount} charged at the transfer point'}</T></div>}</>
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
          {o.suggested && <div><StatusPill tone="ok" icon="check"><span data-testid="badge-suggested" data-coverage-confirmed={o.coverageConfirmed ? 'yes' : 'no'}>{o.coverageConfirmed ? <T>Lowest price</T> : <T>Lowest price, coverage not confirmed</T>}</span></StatusPill></div>}
          {!o.complete && (
            <div data-testid="badge-incomplete"><StatusPill tone="need" icon="alert"><T>Incomplete</T></StatusPill>
              <ul className="plain-list small">{o.incompleteReasons.map((r, i) => <li key={i} data-testid="incomplete-reason" data-code={r.code} dir="auto"><ReasonText r={r} /></li>)}</ul>
              {o.eligible && o.choosable && !o.chosen && <div className="small muted" data-testid="incomplete-choosable"><T>It is never marked Lowest price or ranked first, but you can choose it by acknowledging what is not priced.</T></div>}</div>
          )}
          {!o.eligible && (
            <div data-testid="badge-ineligible"><StatusPill tone="need" icon="ban">{o.ineligible.some((r) => r.code === 'image_unconfirmed') ? <T>Not confirmed</T> : <T>Not eligible</T>}</StatusPill>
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
        <div className="stack" style={{ gap: 6 }}>
          {o.chosen && (
            <>
              <StatusPill tone="ok" icon="check"><span data-testid="badge-chosen"><T>Chosen</T></span></StatusPill>
              {!o.complete && ack && <div className="small" data-testid="chosen-ack"><Icon name="info" size={14} /> <T>Acknowledged as not priced, and stated as not included in the quotation:</T> {ack.components.map((k, i) => <span key={k}>{i > 0 ? ', ' : ' '}{trd(UNPRICED_WORDS[k] ?? k)}</span>)}</div>}
            </>
          )}
          {!locked && (
            <label className="check-row"><input type="radio" name="optionPick" data-testid="choose" checked={selected} disabled={!canEdit || !ok} onChange={onSelect} title={why ?? undefined} /><span><T>Choose this option</T></span></label>
          )}
          {why && <div className="small muted" data-testid="choose-why">{why}</div>}
        </div>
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
