'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useEffect, useRef, useState } from 'react';
import { apiFetch, errorInfo, json } from '@/lib/client';
import { coverageBody, noPreview, UNPRICED_WORDS, type CompareOption, type Comparison, type CoverageAnswer, type CoverageAsk as Ask, type MarginPreview } from '@/lib/compare';
import { placeKindOf } from '@/lib/rfq';
import type { Refusal } from '@/lib/check';
import type { QuotationData } from '@/lib/quotation';
import type { Mode, SourcingQuote } from '@/lib/types';
import { Card } from '@/components/ui';
import { T, TD, useTr, useTrD } from '@/components/T';
import { MarginForm, type QuoteInput } from '@/components/features/quotation/Quotation';
import { Compare } from './Compare';
import { CoverageAsk, type CoverageValue } from './CoverageAsk';
import { CoverageAutoList } from '@/components/features/rfqs/AutoAnswers';
import { ImageFigures, figuresFrom, figuresToPost, type Figures } from './ImageFigures';

const NO_DATA: QuotationData = { stage: '', status: '', chosen: null, margin: null, quotation: null, history: [], draft: null, paymentTerms: false };

/**
 * "REVIEW THE PRICE" (decision 23, merges 2 and 3): ONE screen. The comparison opens by itself (POST compare/open, once, when partner prices are in and nothing is compared yet); "Compare again" rebuilds it.
 * The person picks an option (a radio: nothing is picked for them, the Lowest price one is only marked), and for the one picked the screen shows what has to be answered: the figures read from a partner's image with
 * a tick that they were checked against the attachment, the coverage question(s) (the partner's sentence and Spot's reading are TEXT: Yes and No start empty), a tick for each thing the option does not price, the cost, the
 * markup (starting with the SUGGESTED percent), the payment terms (only when the company switch is on) and the language. ONE button, "Make the quotation draft at X%", posts every answer
 * (POST /rfqs/:id/review-price); the server checks each in one transaction and a refusal is shown beside the answer it names (`error.params.answer`).
 */
export function ReviewPrice({ rfqId, canEdit, comparison, margin, quotation, quotes }: { rfqId: string; canEdit: boolean; comparison: Comparison | null; margin: MarginPreview | null; quotation: QuotationData | null; quotes: SourcingQuote[] }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const [openErr, setOpenErr] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [figs, setFigs] = useState<Record<string, Figures>>({});
  const [cov, setCov] = useState<Record<string, CoverageValue>>({});
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  // round 5.0 (DESTINATION-CHARGES.md rows R, Q): the person's answer about destination charges the partner says nothing of; nothing is picked for them
  const [destAns, setDestAns] = useState<'included' | 'not_included' | null>(null);
  const [extra, setExtra] = useState<Ask[]>([]);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [figError, setFigError] = useState<Record<string, string>>({});
  const opened = useRef(false);
  const options = comparison?.options ?? [];
  const sent = comparison?.quotationSent === true;
  // decision 53: while a revision is open the SENT quotation is what the customer holds, and a new version is made beside it: the form stays open until that new draft exists
  const revisionOpen = quotation?.revision?.open === true;
  const hasQuotation = !!quotation?.quotation && !(revisionOpen && quotation.quotation.status === 'sent');

  // the comparison opens by itself: once, when partner prices are in and nothing is compared yet
  useEffect(() => {
    if (opened.current || !canEdit || sent || options.length > 0 || quotes.length === 0) return;
    opened.current = true;
    setOpening(true);
    void (async () => {
      const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/compare/open`, json('POST', {})).catch(() => null);
      if (!r) setOpenErr(tr('The service is not answering. Try again in a moment.'));
      else if (!r.ok) setOpenErr((await errorInfo(r)).text);
      setOpening(false);
      router.refresh();
    })();
  }, [canEdit, sent, options.length, quotes.length, rfqId, router, tr]);

  const imageQuotesOf = (o: CompareOption) => quotes.filter((q) => o.partnerQuoteIds.includes(q.id) && q.read_from_image && !q.image_confirmed_by);
  const imageOnly = (o: CompareOption) => !o.eligible && o.ineligible.length > 0 && o.ineligible.every((r) => r.code === 'image_unconfirmed') && imageQuotesOf(o).length > 0;
  const pickable = (o: CompareOption) => canEdit && !sent && !hasQuotation && o.price != null && ((o.eligible && o.choosable) || imageOnly(o));
  const sel = options.find((o) => o.id === selectedId) ?? null;

  function choose(o: CompareOption) {
    setSelectedId(o.id); setRefusal(null); setExtra([]); setCov({}); setTicked(new Set()); setDestAns(null); setFigError({});
    setFigs(Object.fromEntries(imageQuotesOf(o).map((q) => [q.id, figuresFrom(q)])));
  }

  const imgs = sel ? imageQuotesOf(sel) : [];
  // A price read from an image cannot be asked about by the server before its figures are confirmed, so on a one-lane RFQ the question is put from what the quote itself says (the coverage as read, the partner's sentence;
  // no suggestion: nothing is confirmed yet). The answer is the person's and goes in the same request; if the server asks for something else it says so and the questions come back in the refusal (`extra`).
  const lanes = comparison?.lanes ?? [];
  const prebuilt: Ask[] = sel && imageOnly(sel) && !sel.coverageQuestion.needed && lanes.length <= 1 && sel.partnerQuoteIds.length === 1
    ? imgs.map((q) => ({ quoteId: q.id, destination: lanes[0]?.destination ?? '', read: q.coverage as unknown as Ask['read'], sentence: q.evidence?.coverage ?? null, preAnswer: null, prePlace: q.coverage?.covers_to ?? '' }))
    : [];
  const asks: Ask[] = sel ? (sel.coverageQuestion.needed && sel.coverageQuestion.questions.length ? sel.coverageQuestion.questions : extra.length ? extra : prebuilt) : [];
  const kindOf = (a: Ask) => {
    const leg = sel?.legs.find((l) => l.quote_id === a.quoteId);
    const lane = comparison?.lanes?.[(leg?.lanes[leg.lanes.length - 1] ?? 1) - 1];
    return placeKindOf((lane?.mode ?? comparison?.mode ?? 'FCL') as Mode);
  };
  const answerOf = (v: CoverageValue | undefined): CoverageAnswer | null => (!v ? null : v.answer === 'yes' ? { answer: 'yes' } : v.place.locode && v.place.text.trim() ? { answer: 'no', place: v.place.text.trim() } : null);
  const unpriced = sel && !sel.complete ? sel.unpriced : [];
  const destAsk = unpriced.find((u) => u.ask)?.ask ?? null;
  // what the cost becomes when the person says "Not included" and our tariff has a line: the markup preview is worked out on it (the server checks the same figure)
  // round 5.0 (DESTINATION-CHARGES.md P2, I2, C2): a No on a rate whose charges the partner priced or said makes them the charges at the stop; our tariff then prices the destination's own charges, shown here
  const lastQuote = sel ? sel.partnerQuoteIds[sel.partnerQuoteIds.length - 1] : undefined;
  const destTariff = sel?.components.dest_tariff ?? null;
  const shortAlready = !!sel?.incompleteReasons.some((r) => r.code === 'stops_short' && (sel.partnerQuoteIds.length === 1 || sel.partnerQuoteIds[Number(r.params?.leg ?? 1) - 1] === lastQuote));
  const noOnLast = !!lastQuote && cov[lastQuote]?.answer === 'no' && !shortAlready;
  const stopTyped = ((lastQuote ? cov[lastQuote] : undefined) as { place?: { text?: string } } | undefined)?.place?.text?.trim() ?? '';
  const noDest = sel ? (sel.coverageQuestion.questions.find((q) => q.quoteId === lastQuote)?.destination ?? sel.coverageQuestion.destination) : '';
  // round 5.0 (fourth W3 review): the full set of lines the quotation will state after the No, and what our tariff adds, as the server's table works them out (lib/compare.ts noPreview, tested)
  const preview = noOnLast && sel ? noPreview({ ours: sel.components.destination.state !== 'not_needed', from: sel.components.destination.from ?? null, words: sel.components.dest_words ?? null, destTariff, destAns, place: stopTyped, dest: noDest }) : null;
  const tariffByNo = preview?.tariffAdd ?? 0;
  const cost = sel?.price == null ? null : Math.round((sel.price + (destAns === 'not_included' && destAsk?.tariff ? Number(destAsk.tariff) : 0) + tariffByNo) * 100) / 100;

  // why the one button waits (shown as words beside it); nothing here decides anything: the server checks every answer
  const blocked = !sel ? tr('Choose an option first.')
    : imgs.some((q) => !figs[q.id]?.ticked) ? tr('Tick that you checked the figures read from the image against the attachment.')
      : asks.some((a) => !answerOf(cov[a.quoteId])) ? tr('Answer the coverage question.')
        : destAsk && !destAns ? tr('Say whether the destination charges are included in the partner’s price.')
        : unpriced.length > 0 && !unpriced.every((u) => u.ask || ticked.has(u.component)) ? tr('Tick each thing the option does not price.')
          : null;

  async function make(q: QuoteInput) {
    if (!sel) return;
    setRefusal(null); setFigError({});
    const images: Array<{ quoteId: string; figures?: Record<string, unknown> }> = [];
    for (const iq of imgs) {
      const f = figuresToPost(iq, figs[iq.id]!);
      if ('error' in f) { setFigError({ [iq.id]: f.error === 'currency' ? tr('The currency is three letters, for example USD.') : f.error === 'amount' ? tr('The price must be a number above zero.') : tr('The transit time is a whole number of days.') }); return; }
      images.push({ quoteId: iq.id, ...(f.figures ? { figures: f.figures } : {}) });
    }
    const answers = asks.map((a) => answerOf(cov[a.quoteId])!).filter(Boolean);
    const coverage = coverageBody(answers);
    const body = { images, option: { id: sel.id, quoteIds: sel.partnerQuoteIds }, acknowledgedReasons: [...unpriced.filter((u) => !u.ask).map((u) => u.component), ...(destAsk && destAns ? [`destination:${destAns}`] : [])], ...(coverage ? { coverage } : {}), quotation: q };
    setBusy(true);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/review-price`, json('POST', body)).catch(() => null);
    setBusy(false);
    if (!r) return setRefusal({ answer: null, text: tr('The service is not answering. Try again in a moment.') });
    if (!r.ok) {
      const e = await errorInfo(r);
      // the server asks a coverage question the screen did not show (an image option on a two-lane RFQ, say): the refusal carries it, and nothing was saved
      const qs = (e.params as { questions?: Ask[] }).questions;
      if (e.code === 'coverage_question' && Array.isArray(qs) && qs.length) { setExtra(qs); setCov({}); }
      // round 5.0: the price changed when the answer was applied: nothing was saved; the comparison is read again so the markup preview is worked out on the new price before anything is made
      if (typeof (e.params as { price_after?: unknown }).price_after === 'string') router.refresh();
      return setRefusal({ answer: typeof e.params.answer === 'string' ? e.params.answer : null, text: e.text });
    }
    setSelectedId(null); setExtra([]); setCov({}); setTicked(new Set()); setDestAns(null);
    router.refresh();
  }

  const data: QuotationData | null = sel && margin ? {
    ...(quotation ?? NO_DATA),
    chosen: { optionId: sel.id, cost, currency: sel.currency, validUntil: sel.validUntil, routing: sel.routing, transitDays: sel.transitDays, through: sel.through, usable: true, unpriced: unpriced.filter((u) => !(u.ask && destAns === 'included') && !(u.ask && destAns === 'not_included' && u.ask.tariff)).map((u) => ({ component: u.component, text: u.text, ...(u.charges ? { charges: u.charges } : {}), ...(u.parts ? { parts: u.parts } : {}) })), acknowledgement: null,
      legs: sel.legs.map((l) => ({ quote_id: l.quote_id, partner: l.partner, lanes: l.lanes, transit_days: l.transit_days, routing: l.routing, via_port: l.via_port })) },
    margin: { suggestedPct: margin.suggestion.pct, source: margin.suggestion.source, note: margin.suggestion.note ?? null, minimumPct: margin.minimum, mode: margin.suggestion.mode, result: null },
  } : null;
  const mine = (a: string) => (refusal && refusal.answer === a ? refusal.text : null);

  return (
    <>
      {comparison && <Compare rfqId={rfqId} canEdit={canEdit} comparison={comparison} selectedId={selectedId} onSelect={choose} pickable={pickable} opening={opening} />}
      {!comparison && opening && <p className="muted" data-testid="compare-opening" role="status"><T>Opening the comparison…</T></p>}
      {openErr && <p className="form-error" role="alert" data-testid="compare-error">{openErr}</p>}
      {comparison?.revision && canEdit && !hasQuotation && (
        <p className="notice" role="status" data-testid="revision-banner"><T vars={{ n: comparison.revision.standingVersion, next: comparison.revision.standingVersion + 1 }}>{'The customer changed the request after version {n} was sent. Version {n} stays valid for the customer until you send the new version. What you choose and confirm here becomes version {next}: it goes through the same checks and Send again.'}</T></p>
      )}
      {canEdit && !sent && !hasQuotation && options.length > 0 && (
        <Card as="section" className="section-card" aria-labelledby="review-h" data-testid="review-form">
          <h2 id="review-h"><T>Review the price</T></h2>
          {!sel && <p className="muted" style={{ margin: 0 }} data-testid="review-hint"><T>Choose an option above: the questions about it appear here. Nothing is chosen for you.</T></p>}
          {sel && (
            <>
              {imgs.map((q) => <ImageFigures key={q.id} q={q} value={figs[q.id] ?? figuresFrom(q)} error={figError[q.id] ?? null} onChange={(v) => setFigs((x) => ({ ...x, [q.id]: v }))} />)}
              {mine('images') && <p className="form-error" role="alert" data-testid="refusal-images">{mine('images')}</p>}
              {(sel.coverageQuestion.auto?.length ?? 0) > 0 && <CoverageAutoList rfqId={rfqId} items={sel.coverageQuestion.auto ?? []} canEdit={canEdit} />}
              {asks.length > 0 && <div className="stack" data-testid="coverage-asks">{asks.map((a) => <CoverageAsk key={a.quoteId} rfqId={rfqId} ask={a} kind={kindOf(a)} value={cov[a.quoteId] ?? null} onChange={(v) => setCov((x) => ({ ...x, [a.quoteId]: v }))} />)}</div>}
              {preview && <div className="small" role="status" data-testid="no-adds-exclusions"><T>This quotation will state that this is not included:</T><ul className="plain-list">{preview.lines.map((l, i) => <li key={i} dir="auto"><TD vars={l.vars}>{l.text}</TD></li>)}</ul></div>}
              {tariffByNo > 0 && sel && <p className="small" role="status" data-testid="no-adds-tariff">{tr('The rate stops short, so the partner’s destination charges are those where it stops: our tariff for the destination’s own charges is added ({amount}).', { amount: `${sel.currency} ${tariffByNo.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` })}</p>}
              {unpriced.length > 0 && (
                <fieldset className="stack" style={{ gap: 6, border: '1px solid var(--line, #d1d5db)', borderRadius: 8, padding: 10 }} data-testid="ack-panel">
                  <legend className="small"><b><T>This option does not price everything</T></b></legend>
                  {unpriced.map((u, i) => (u.ask ? (
                    <div key={`ask-${i}`} className="small stack" style={{ gap: 4 }} data-testid="dest-charges-ask" data-component={u.component} role="radiogroup">
                      <b>{u.text}</b>
                      <label className="check-row"><input type="radio" name="dest-charges" data-testid="dest-charges-included" checked={destAns === 'included'} onChange={() => setDestAns('included')} /><span><T>Included in the partner’s price</T></span></label>
                      <label className="check-row"><input type="radio" name="dest-charges" data-testid="dest-charges-not-included" checked={destAns === 'not_included'} onChange={() => setDestAns('not_included')} />
                        <span>{u.ask.tariff ? tr('Not included: add our tariff ({amount})', { amount: `${u.ask.currency ?? ''} ${Number(u.ask.tariff).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim() }) : <T>Not included: the quotation will say so</T>}</span></label>
                    </div>
                  ) : (
                    <label key={`${u.component}-${i}`} className="small" data-testid="ack-item" data-component={u.component} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                      <input type="checkbox" name={`ack-${u.component}`} checked={ticked.has(u.component)} onChange={(e) => setTicked((prev) => { const n = new Set(prev); if (e.target.checked) n.add(u.component); else n.delete(u.component); return n; })} />
                      <span><b>{u.parts?.length ? u.text : trd(UNPRICED_WORDS[u.component] ?? u.text)}</b>. <T>I understand this is not priced and will be stated as not included</T>.</span>
                    </label>
                  )))}
                </fieldset>
              )}
              {mine('option') && <p className="form-error" role="alert" data-testid="refusal-option">{mine('option')}</p>}
              {refusal && refusal.answer === null && <p className="form-error" role="alert" data-testid="refusal-other">{refusal.text}</p>}
              {data && <MarginForm rfqId={rfqId} data={data} revise={false} onDone={() => undefined} review={{ onMake: (q) => void make(q), busy, blocked, error: mine('quotation') }} />}
            </>
          )}
        </Card>
      )}
    </>
  );
}
