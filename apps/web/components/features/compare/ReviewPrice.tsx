'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useEffect, useRef, useState } from 'react';
import { apiFetch, errorInfo, json } from '@/lib/client';
import { coverageBody, UNPRICED_WORDS, type CompareOption, type Comparison, type CoverageAnswer, type CoverageAsk as Ask, type MarginPreview } from '@/lib/compare';
import { placeKindOf } from '@/lib/rfq';
import type { Refusal } from '@/lib/check';
import type { QuotationData } from '@/lib/quotation';
import type { Mode, SourcingQuote } from '@/lib/types';
import { Card } from '@/components/ui';
import { T, useTr, useTrD } from '@/components/T';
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
    setSelectedId(o.id); setRefusal(null); setExtra([]); setCov({}); setTicked(new Set()); setFigError({});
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

  // why the one button waits (shown as words beside it); nothing here decides anything: the server checks every answer
  const blocked = !sel ? tr('Choose an option first.')
    : imgs.some((q) => !figs[q.id]?.ticked) ? tr('Tick that you checked the figures read from the image against the attachment.')
      : asks.some((a) => !answerOf(cov[a.quoteId])) ? tr('Answer the coverage question.')
        : unpriced.length > 0 && !unpriced.every((u) => ticked.has(u.component)) ? tr('Tick each thing the option does not price.')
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
    const body = { images, option: { id: sel.id, quoteIds: sel.partnerQuoteIds }, acknowledgedReasons: unpriced.map((u) => u.component), ...(coverage ? { coverage } : {}), quotation: q };
    setBusy(true);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/review-price`, json('POST', body)).catch(() => null);
    setBusy(false);
    if (!r) return setRefusal({ answer: null, text: tr('The service is not answering. Try again in a moment.') });
    if (!r.ok) {
      const e = await errorInfo(r);
      // the server asks a coverage question the screen did not show (an image option on a two-lane RFQ, say): the refusal carries it, and nothing was saved
      const qs = (e.params as { questions?: Ask[] }).questions;
      if (e.code === 'coverage_question' && Array.isArray(qs) && qs.length) { setExtra(qs); setCov({}); }
      return setRefusal({ answer: typeof e.params.answer === 'string' ? e.params.answer : null, text: e.text });
    }
    setSelectedId(null); setExtra([]); setCov({}); setTicked(new Set());
    router.refresh();
  }

  const data: QuotationData | null = sel && margin ? {
    ...(quotation ?? NO_DATA),
    chosen: { optionId: sel.id, cost: sel.price, currency: sel.currency, validUntil: sel.validUntil, routing: sel.routing, transitDays: sel.transitDays, through: sel.through, usable: true, unpriced: unpriced.map((u) => ({ component: u.component, text: u.text, ...(u.charges ? { charges: u.charges } : {}) })), acknowledgement: null,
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
              {unpriced.length > 0 && (
                <fieldset className="stack" style={{ gap: 6, border: '1px solid var(--line, #d1d5db)', borderRadius: 8, padding: 10 }} data-testid="ack-panel">
                  <legend className="small"><b><T>This option does not price everything</T></b></legend>
                  {unpriced.map((u) => (
                    <label key={u.component} className="small" data-testid="ack-item" data-component={u.component} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                      <input type="checkbox" name={`ack-${u.component}`} checked={ticked.has(u.component)} onChange={(e) => setTicked((prev) => { const n = new Set(prev); if (e.target.checked) n.add(u.component); else n.delete(u.component); return n; })} />
                      <span><b>{trd(UNPRICED_WORDS[u.component] ?? u.text)}</b>. <T>I understand this is not priced and will be stated as not included</T>.</span>
                    </label>
                  ))}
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
