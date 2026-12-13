'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { formatWhen } from '@/lib/rfq';
import { dayText, exclusionLines, LANGUAGES, parsePct, type CreditWarning, type DraftView, type PaymentTerms, type QuotationData, type SanctionsHit } from '@/lib/quotation';
import { Card, Icon, Latin } from '@/components/ui';
import { InfoTip } from '@/components/ui/Notice';
import { T, TD, useLang, useTr, useTrD, useZone } from '@/components/T';
import { MarkupNote } from '@/components/features/compare/MarkupNote';
import { ReasonText } from '../compare/ReasonText';
import { StuckSending } from './StuckSending';
import { QuotationHistory } from './QuotationHistory';
import { DraftFooter } from './DraftFooter';
import { AskOnce } from '@/components/features/choices/AskOnce';
import type { PendingAnswer, PendingChoice } from '@/lib/choices';
import { REFUSAL_WORDS, windowLine } from '@/lib/whatsapp';

interface Notice { kind: 'changed' | 'signature'; }
type Said = { ok: boolean; text: string } | null;

async function call(path: string, method: string, body: unknown, down: string): Promise<{ ok: boolean; status: number; data: any; text: string }> {
  const r = await apiFetch(path, json(method, body)).catch(() => null);
  if (!r) return { ok: false, status: 0, data: null, text: down };
  const copy = r.clone();
  if (r.ok) return { ok: true, status: r.status, data: await r.json().catch(() => null), text: '' };
  const data = await copy.json().catch(() => null);
  return { ok: false, status: r.status, data, text: await errorText(r) };
}

/** Step 3, "Quotation": confirm the margin, make the draft, read it, press Send. Nothing is sent until the person presses Send on the draft they read. */
export function Quotation({ rfqId, canEdit, data }: { rfqId: string; canEdit: boolean; data: QuotationData }) {
  const q = data.quotation, draft = data.draft;
  const [notice, setNotice] = useState<Notice | null>(null);
  const [revising, setRevising] = useState(false);
  const sent = q?.status === 'sent' || q?.status === 'accepted';
  return (
    <Card as="section" className="section-card" aria-labelledby="quote-h" data-testid="quotation">
      <div className="title-row"><h2 id="quote-h"><T>Quotation</T></h2><InfoTip testId="quotation-note"><T>The quotation shows the selling price only: never the cost, the markup or who the partner is. Nothing is sent until you press Send.</T></InfoTip></div>
      {(data.fxWarnings ?? []).map((w) => <p key={w.code} className="notice" role="status" data-testid="quotation-fx-warning" dir="auto"><Icon name="alert" size={16} /> <ReasonText r={w} /></p>)}
      {!q && data.chosen && !data.chosen.usable && <p className="notice" role="status" data-testid="quotation-unusable"><T>The chosen option can no longer be used (the prices were compared again, or it is not eligible). Choose an option again in the comparison.</T></p>}
      {revising && data.chosen?.usable && canEdit && <MarginForm rfqId={rfqId} data={data} revise onDone={() => setRevising(false)} />}
            {q && !revising && (
        <>
          <Summary q={q} rfqId={rfqId} />
          {q.status === 'draft' && draft && <DraftCard key={draft.hash} rfqId={rfqId} draft={draft} canEdit={canEdit} notice={notice} setNotice={setNotice} />}
          {sent && <SentLine q={q} />}
          {q.status === 'draft' && canEdit && <Withdraw rfqId={rfqId} />}
          {q.status === 'sent' && data.revision?.open && canEdit && data.chosen?.usable && <div><button type="button" className="button" data-testid="revise-start" onClick={() => setRevising(true)}><Icon name="edit" /><T>Make a revised quotation</T></button></div>}
          {q.status === 'sent' && data.revision?.open && !data.chosen?.usable && <p className="muted" style={{ margin: 0 }} data-testid="revise-choose-first"><T>The customer changed the request after this quotation was sent. Choose an option in Review the price above to make a new version; this one stays valid for the customer until then.</T></p>}
        </>
      )}
      {q && !revising && <QuotationHistory rfqId={rfqId} current={q} history={data.history} />}
    </Card>
  );
}

function Summary({ q, rfqId }: { q: NonNullable<QuotationData['quotation']>; rfqId: string }) {
  const lang = useLang();
  const zone = useZone();
  const tr = useTr();
  const trd = useTrD();
  const money = (n: number) => `${q.currency} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <div className="stack" data-testid="quotation-summary" data-version={q.version} data-status={q.status}>
      <dl className="facts">
        <div><dt><T>Selling price</T></dt><dd data-testid="quotation-sell"><Latin>{money(q.sell)}</Latin></dd></div>
        <div><dt><T>Valid until</T></dt><dd data-testid="quotation-valid"><Latin>{q.validUntil}</Latin></dd></div>
        <div><dt><T>Version</T></dt><dd><Latin>{q.version}</Latin></dd></div>
        {q.replaces && <div><dt><T>Replaces</T></dt><dd data-testid="quotation-replaces"><T vars={{ n: q.replaces.version, when: formatWhen(q.replaces.sentAt, lang, zone) }}>{'Version {n}, sent on {when}'}</T></dd></div>}
        <div><dt><T>PDF</T></dt><dd>{q.hasPdf ? <a className="task-link" href={`/api/proxy/rfqs/${encodeURIComponent(rfqId)}/quotation/pdf?version=${q.version}`} target="_blank" rel="noreferrer" data-testid="quotation-pdf"><Icon name="file" size={16} /> <T>Open the PDF</T></a> : <span className="muted"><T>none</T></span>}</dd></div>
      </dl>
      <div className="note-box" data-testid="quotation-inside"><Icon name="lock" /><span><T vars={{ cost: money(q.cost), markup: String(q.marginPct), margin: q.marginOfSellPct.toFixed(2), profit: money(q.profit) }}>{'For you only (never on the PDF or in the mail): cost {cost}, markup on cost {markup}%, margin of the sell price {margin}%, profit {profit}.'}</T></span></div>
      {q.exclusions.length > 0 && (
        <div className="notice" data-testid="quotation-exclusions" role="status">
          <p style={{ margin: 0 }}><b><T>The quotation states that this is not included:</T></b></p>
          <ul className="plain-list">{exclusionLines(q.exclusions).map((e) => <li key={e.key} data-component={e.component} dir="auto">{e.label != null ? tr('{label} not included (its quantity was not stated)', { label: e.label }) : e.vars ? <TD vars={e.vars}>{e.text}</TD> : trd(e.text)}</li>)}</ul>
        </div>
      )}
      {q.terms && <p style={{ margin: 0 }} data-testid="quotation-terms"><b><T>Payment terms</T>:</b> <TermsWords t={q.terms} /></p>}
      {(q.warnings ?? []).map((w) => <CreditLimitWarning key={w.code} w={w} />)}
      {q.belowMinimum && q.minimumWarning && <p className="notice" role="status" data-testid="quotation-below-min"><T>The markup on cost is below the company’s minimum. You can still go on.</T></p>}
      <p className="muted small" style={{ margin: 0 }}>{formatWhen(q.createdAt, lang, zone)}</p>
    </div>
  );
}

/** The payment terms in the reader's language (the same words as the PDF and the mail). */
function TermsWords({ t }: { t: PaymentTerms }) {
  if (t.kind === 'credit') return <T vars={{ n: t.days ?? 0 }}>{'Payment within {n|day}'}</T>;
  return t.kind === 'advance' ? <T>Payment in advance</T> : <T>Payment on delivery</T>;
}

/** The credit-limit warning: shown to the person here only (never on the PDF or in the mail), and it never blocks. */
function CreditLimitWarning({ w }: { w: CreditWarning }) {
  return (
    <p className="notice" role="status" data-testid="quotation-credit-warning" data-code={w.code}>
      <Icon name="alert" size={16} />{' '}
      {w.code === 'credit_limit_exceeded'
        ? <T vars={{ cur: w.params.currency ?? '', total: w.params.total ?? '', limit: w.params.limit ?? '' }}>{'With this quotation, this customer’s open and won quotations come to {cur} {total}, over their credit limit of {cur} {limit}.'}</T>
        : <T vars={{ from: w.params.from ?? '', to: w.params.to ?? '', limit: w.params.limit ?? '' }}>{'This customer has a credit limit of {to} {limit}, but there is no exchange rate from {from} to {to}, so the comparison could not be made.'}</T>}{' '}
      <T>This product does not know what has been paid; the figure counts open and won quotations only.</T>
    </p>
  );
}

function SentLine({ q }: { q: NonNullable<QuotationData['quotation']> }) {
  const lang = useLang();
  const zone = useZone();
  return <p className="notice" role="status" data-testid="quotation-sent"><Icon name="check" /> <T vars={{ when: q.sentAt ? formatWhen(q.sentAt, lang, zone) : '' }}>{'Sent on {when}.'}</T></p>;
}

function Withdraw({ rfqId }: { rfqId: string }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Said>(null);
  async function go() {
    setBusy(true); setMsg(null);
    const r = await call(`/rfqs/${encodeURIComponent(rfqId)}/quotation`, 'DELETE', undefined, tr('The service is not answering. Try again in a moment.'));
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.text });
    router.refresh();
  }
  return (
    <div className="row-wrap">
      <button type="button" className="button" disabled={busy} data-testid="quotation-withdraw" onClick={() => void go()}><Icon name="trash" /><T>Withdraw this draft</T></button>
      {msg && <span className="form-error" role="alert">{msg.text}</span>}
    </div>
  );
}

/** What the markup form hands to the screen that posts it (on "Review the price"): the markup, the language, whether the routing is shown, and the payment terms (only while the company switch is on). */
export interface QuoteInput { marginPct: number; language: 'en' | 'ar' | 'both'; showRouting: boolean; /** The last day the quotation is valid (YYYY-MM-DD): the coordinator's date (decision 56). */ validUntil: string; terms?: { kind: 'advance' | 'on_delivery' | 'credit'; days?: number } | null }
/** `review`: the form is part of "Review the price": the markup field starts with the SUGGESTED percent (the markup never moves because of credit: decision 54), and the ONE button hands the markup to the screen (`onMake`), which posts every answer of the screen together. */
export interface ReviewMode { onMake: (q: QuoteInput) => void; busy: boolean; blocked: string | null; error: string | null }

/**
 * The markup on cost. To REVISE a sent quotation it is confirmed by a person: pressing "Use this markup" (the suggestion) or typing one; the draft is not made until they do.
 * On "Review the price" (`review`) the field starts with the suggestion and the one button of the screen is the confirmation.
 */
export function MarginForm({ rfqId, data, revise, onDone, review }: { rfqId: string; data: QuotationData; revise: boolean; onDone: () => void; review?: ReviewMode }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const base = data.margin?.suggestedPct ?? null;
  // payment terms: only while the company switch is on. The coordinator PICKS (decision 55): nothing is chosen at the start; "No payment terms" is an explicit choice; the customer's standing terms are shown as a fact, never pre-selected
  const pol = data.paymentTerms ? (data.termsPolicy ?? null) : null;
  const [kind, setKind] = useState<'' | 'none' | 'advance' | 'on_delivery' | 'credit'>('');
  const [days, setDays] = useState<number>(0);   // the days of credit start EMPTY too (decision 55): not even the smallest allowed day is chosen for the coordinator
  const sug = base;   // the SUGGESTED markup never moves because of credit (decision 54); the person still confirms
  const [text, setText] = useState(sug != null ? String(sug) : '');
  const [confirmed, setConfirmed] = useState(!!review);   // the suggestion is only in the box: it counts once the person presses the button or types (on "Review the price" the one button is the confirmation)
  // the quotation's validity (decision 56): starts at the EARLIEST validity among the partner quotes of the chosen option (empty when no partner gave one); the coordinator can change it
  const partnerValid = data.chosen?.validUntil ?? null;
  const [validUntil, setValidUntil] = useState<string>(partnerValid ?? '');
  // another option picked on "Review the price": the date starts again at that option's partner validity (never carried from the other option)
  useEffect(() => { setValidUntil(partnerValid ?? ''); }, [partnerValid, data.chosen?.optionId]);
  const today = new Date().toISOString().slice(0, 10);
  const validPast = validUntil !== '' && validUntil < today;
  const validLater = validUntil !== '' && partnerValid != null && validUntil > partnerValid;
  const [language, setLanguage] = useState<'en' | 'ar' | 'both'>('en');
  const [showRouting, setShowRouting] = useState(false);
  const [asking, setAsking] = useState<PendingChoice[] | null>(null);
  // ask-once choice 6 (decision 18): the first time a quotation is made, asked inline; the saved answer is the switch's starting position
  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await apiFetch('/me/choices/pending?keys=quotation_routing').catch(() => null);
      if (!live || !r?.ok) return;
      const p = (await r.json()) as PendingAnswer;
      setShowRouting(p.values.quotation_routing === 'show');
      if (p.choices.length) setAsking(p.choices);
    })();
    return () => { live = false; };
  }, []);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Said>(null);
  const pct = parsePct(text);
  const cost = data.chosen?.cost ?? null, cur = data.chosen?.currency ?? '';
  const min = data.margin?.minimumPct ?? null;
  const below = pct != null && min != null && pct < min;
  const termsPending = !!pol && (kind === '' || (kind === 'credit' && days === 0));
  const validMissing = validUntil === '';
  const ready = confirmed && pct != null && !termsPending && !validMissing && !validPast;
  const termsBody = pol ? (kind === 'none' ? null : kind === 'credit' ? (days > 0 ? { kind, days } : undefined) : kind === '' ? undefined : { kind }) : undefined;
  async function make() {
    if (pct == null || validUntil === '') return;
    if (review) { review.onMake({ marginPct: pct, language, showRouting, validUntil, ...(termsBody !== undefined ? { terms: termsBody } : {}) }); return; }
    setBusy(true); setMsg(null);
    const r = await call(`/rfqs/${encodeURIComponent(rfqId)}/quotation${revise ? '/revise' : ''}`, 'POST', { marginPct: pct, language, showRouting, validUntil, ...(pol ? { terms: termsBody } : {}) }, tr('The service is not answering. Try again in a moment.'));
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.text });
    onDone(); router.refresh();
  }
  return (
    <div className="stack" data-testid="margin-form">
      <h3 style={{ margin: 0 }}><T>Confirm the markup on cost</T></h3>
      {data.chosen && data.chosen.unpriced.length > 0 && (
        <div className="notice" data-testid="form-exclusions" role="status">
          <p style={{ margin: 0 }}><b><T>This quotation will state that this is not included:</T></b></p>
          <ul className="plain-list">{exclusionLines(data.chosen.unpriced).map((e) => <li key={e.key} data-component={e.component} dir="auto">{e.label != null ? tr('{label} not included (its quantity was not stated)', { label: e.label }) : e.vars ? <TD vars={e.vars}>{e.text}</TD> : trd(e.text)}</li>)}</ul>
        </div>
      )}
      {data.chosen && (data.chosen.legs?.length ?? 0) > 0 && <ChosenLegs chosen={data.chosen} />}
      {cost != null && <p style={{ margin: 0 }} data-testid="margin-cost"><T vars={{ cost: `${cur} ${cost.toLocaleString('en-US', { minimumFractionDigits: 2 })}` }}>{'The cost of the chosen option is {cost}.'}</T></p>}
      {pol && (
        <div className="stack" data-testid="terms-choice">
          <label className="field" style={{ maxInlineSize: 320 }}><span><T>Payment terms</T></span>
            <select className="input" name="quoteTerms" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} data-testid="terms-kind">
              <option value="" disabled>{tr('Choose payment terms')}</option><option value="none">{tr('No payment terms')}</option><option value="advance">{tr('In advance')}</option><option value="on_delivery">{tr('On delivery')}</option>
              <option value="credit" disabled={pol.allowedDays.length === 0 && (pol.approvalDays ?? []).length === 0}>{tr('Credit')}</option>
            </select></label>
          {kind === 'credit' && (
            <label className="field" style={{ maxInlineSize: 220 }}><span><T>Days of credit</T></span>
              <select className="input" name="quoteTermsDays" value={days} onChange={(e) => setDays(Number(e.target.value))} data-testid="terms-days">
                <option value={0} disabled>{tr('Choose the days')}</option>
                {pol.allowedDays.map((d) => <option key={d} value={d}>{tr('{n|day}', { n: d })}</option>)}
                {(pol.approvalDays ?? []).map((d) => <option key={d} value={d}>{tr('{n|day} (needs the manager’s approval)', { n: d })}</option>)}
              </select></label>
          )}
          {kind === 'credit' && (pol.approvalDays ?? []).includes(days) && <p className="notice info" role="status" data-testid="credit-needs-approval"><Icon name="info" size={16} /> <T vars={{ name: data.approval?.manager ?? '', n: days }}>{'Credit of {n|day} is beyond what this customer may have. {name} must approve it before the quotation can be sent.'}</T></p>}
          {pol.allowedDays.length === 0 && <p className="muted small" style={{ margin: 0 }} data-testid="terms-no-credit"><T>No credit can be offered to this customer. The Owner sets the days this customer may have on the customer record.</T></p>}
          {pol.standing && <p className="muted small" style={{ margin: 0 }} data-testid="terms-standing"><T vars={{ terms: pol.standing.kind === 'credit' ? (pol.standing.days ? tr('{n|day}', { n: pol.standing.days }) : tr('Credit')) : pol.standing.kind === 'advance' ? tr('In advance') : tr('On delivery') }}>{'This customer’s standing terms: {terms}'}</T></p>}
          <p className="muted small" style={{ margin: 0 }}><T>Stating payment terms is your choice: pick one, or No payment terms.</T></p>
        </div>
      )}
      {asking && <AskOnce inline choices={asking} onDone={() => { setAsking(null); void apiFetch('/me/choices/pending?keys=quotation_routing').then(async (r) => { if (r.ok) setShowRouting(((await r.json()) as PendingAnswer).values.quotation_routing === 'show'); }).catch(() => null); }} />}
      {sug == null && <p className="notice info" role="status" data-testid="margin-none-set"><Icon name="info" size={16} /> <T>No default markup is set: type the markup</T></p>}
      {sug != null && (
        <div className="row-wrap" data-testid="margin-suggestion">
          <span><T vars={{ pct: String(sug) }}>{'Suggested markup on cost: {pct}%'}</T>{data.margin?.source === 'rule' ? <> (<T>from a markup rule</T>)</> : <> (<T>the company’s usual</T>)</>}</span>
          {!review && <button type="button" className="button" data-testid="margin-use" disabled={confirmed && text === String(sug)} onClick={() => { setText(String(sug)); setConfirmed(true); }}><Icon name="check" /><T>Use this markup</T></button>}
        </div>
      )}
      <label className="field" style={{ maxInlineSize: 220 }}><span><T>Markup on cost (%)</T></span>
        <input className="input" name="marginPct" inputMode="decimal" value={text} onChange={(e) => { setText(e.target.value); setConfirmed(true); }} data-testid="margin-input" aria-invalid={text !== '' && pct == null} /></label>
      {text !== '' && pct == null && <p className="form-error" role="alert"><T>Give a number from 0 up to (not including) 100.</T></p>}
      {!review && !confirmed && <p className="muted" style={{ margin: 0 }} data-testid="margin-unconfirmed"><T>The markup is yours to decide: press “Use this markup” or type one. The draft is not made until you do.</T></p>}
      {ready && cost != null && <MarkupNote cost={cost} pct={pct} currency={cur} testId="margin-preview" />}
      {below && <p className="notice" role="status" data-testid="margin-below-min"><T vars={{ min: String(min) }}>{'This markup on cost is below the company’s minimum of {min}%. You can still go on.'}</T></p>}
      {data.approval && ((data.approval.markupPolicy === 'always' && pct != null) || (data.approval.markupPolicy === 'below_minimum' && below)) && <p className="notice info" role="status" data-testid="margin-needs-approval"><Icon name="info" size={16} /> <T vars={{ name: data.approval.manager }}>{'{name} is asked to approve this markup. The draft is made, and it can be sent once they approve.'}</T></p>}
      <div className="stack" data-testid="validity-choice">
        <label className="field" style={{ maxInlineSize: 220 }}><span><T>Valid until</T></span>
          <input className="input" type="date" name="validUntil" dir="ltr" value={validUntil} min={today} onChange={(e) => setValidUntil(e.target.value)} data-testid="valid-until-input" aria-invalid={validPast} /></label>
        {partnerValid && <p className="muted small" style={{ margin: 0 }} data-testid="valid-partner"><T vars={{ date: dayText(partnerValid) }}>{'The partner’s quote is valid until {date}.'}</T></p>}
        {validLater && <p className="notice info" role="status" data-testid="valid-later-notice"><Icon name="info" size={16} /> <T vars={{ date: dayText(partnerValid ?? '') }}>{'This is later than the partner’s validity ({date})'}</T></p>}
        {validPast && <p className="form-error" role="alert" data-testid="valid-past"><T>The valid-until date is in the past. Give today or a later date.</T></p>}
      </div>
      <div className="inline-form">
        <label className="field" style={{ maxInlineSize: 260 }}><span><T>Language of the quotation</T></span>
          <select className="input" name="quoteLanguage" value={language} onChange={(e) => setLanguage(e.target.value as 'en' | 'ar' | 'both')} data-testid="quotation-language">
            {LANGUAGES.map((l) => <option key={l.value} value={l.value}>{trd(l.label)}</option>)}
          </select></label>
        <label className="switch-row"><span className="switch"><input type="checkbox" name="showRouting" role="switch" checked={showRouting} onChange={(e) => setShowRouting(e.target.checked)} data-testid="show-routing" /><i /></span>
          <span className="switch-text"><b><T>Show the customer whether it is direct or via transshipment</T></b></span></label>
      </div>
      <div className="row-wrap">
        <button type="button" className="button primary" disabled={!ready || busy || !!review?.busy || !!review?.blocked} data-testid="quotation-make" onClick={() => void make()}><Icon name="edit" />{review ? (pct != null ? <T vars={{ pct: String(pct) }}>{'Make the quotation draft at {pct}%'}</T> : <T>Make the quotation draft</T>) : pct != null && ready ? <T vars={{ pct: String(pct) }}>{'Make the draft at {pct}%'}</T> : <T>Make the draft</T>}</button>
        {revise && <button type="button" className="button" onClick={onDone}><T>Cancel</T></button>}
      </div>
      {termsPending && <p className="muted small" style={{ margin: 0 }} data-testid="terms-unchosen">{kind === 'credit' ? <T>Choose the days of credit to go on.</T> : <T>Choose the payment terms, or No payment terms, to go on.</T>}</p>}
      {validMissing && <p className="muted small" style={{ margin: 0 }} data-testid="valid-missing">{partnerValid == null ? <T>No partner gave a validity: enter the date this quotation is valid until.</T> : <T>Enter the date this quotation is valid until.</T>}</p>}
      {review?.blocked && <p className="muted small" style={{ margin: 0 }} data-testid="review-blocked">{review.blocked}</p>}
      {(msg || review?.error) && <p className="form-error" role="alert" data-testid="quotation-error">{msg?.text ?? review?.error}</p>}
    </div>
  );
}

/** The legs of a two-lane option, as the quotation will list them (the PDF and the mail show the lanes, mode, transit and, when ticked, the routing: never the partner). The partner names here are for you only. */
function ChosenLegs({ chosen }: { chosen: NonNullable<QuotationData['chosen']> }) {
  const legs = chosen.legs ?? [];
  return (
    <div className="note-box" style={{ display: 'block' }} data-testid="quotation-legs">
      <p style={{ margin: 0 }}><b>{chosen.through ? <T>The quotation lists both lanes (one through rate).</T> : <T>The quotation lists both lanes, one leg each.</T>}</b></p>
      <ul className="plain-list small">{legs.map((l) => <li key={l.quote_id} data-testid="quotation-leg" dir="auto"><T vars={{ n: l.lanes.length > 1 ? '1 + 2' : String(l.lanes[0]) }}>{'Lane {n}'}</T>: {l.partner}{l.transit_days != null && <>, <T vars={{ n: l.transit_days }}>{'{n|day}'}</T></>}</li>)}</ul>
      {chosen.transitDays != null && <p className="small muted" style={{ margin: 0 }}><T vars={{ n: chosen.transitDays }}>{'Total transit time: {n|day}'}</T>{!chosen.through && <> (<T>transfer time between lanes is not included</T>)</>}</p>}
    </div>
  );
}

/** The draft as the person reads it: To, Cc, subject, body (editable until sent), the PDF, the sanctions lines and the Send button, which sends the hash of what is on screen. */
function DraftCard({ rfqId, draft, canEdit, notice, setNotice }: { rfqId: string; draft: DraftView; canEdit: boolean; notice: Notice | null; setNotice: (n: Notice | null) => void }) {
  const tr = useTr();
  const router = useRouter();
  const [to, setTo] = useState(draft.to.join(', '));
  const [cc, setCc] = useState(draft.cc.join(', '));
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [hash, setHash] = useState(draft.hash);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Said>(null);
  const [blocked, setBlocked] = useState<SanctionsHit[] | null>(draft.sanctions.blocked ? draft.sanctions.hits : null);
  // the footer stored with the draft (decision 36): read-only under the words; a changed footer holds Send until the person has read the draft again
  const [footerStale, setFooterStale] = useState(false);
  const [footerKey, setFooterKey] = useState(0);
  const onFooter = useCallback((s: { changed: boolean; hash: string }) => { setFooterStale(s.changed); if (!s.changed) setHash((h) => (dirtyRef.current ? h : s.hash)); }, []);
  const dirtyRef = useRef(false);
  const list = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const dirty = subject !== draft.subject || body !== draft.body || list(to).join() !== draft.to.join() || list(cc).join() !== draft.cc.join();
  dirtyRef.current = dirty;
  const down = tr('The service is not answering. Try again in a moment.');

  async function save() {
    setBusy(true); setMsg(null);
    const r = await call(`/rfqs/${encodeURIComponent(rfqId)}/quotation/message`, 'PATCH', { to: list(to), cc: list(cc), subject, body }, down);
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.text });
    setHash(r.data.hash); setNotice(null); setMsg({ ok: true, text: tr('Saved') }); router.refresh();
  }
  async function send() {
    setBusy(true); setMsg(null);
    const r = await call(`/rfqs/${encodeURIComponent(rfqId)}/messages/${encodeURIComponent(draft.id)}/send`, 'POST', { content_hash: hash }, down);
    setBusy(false);
    if (r.ok) { setNotice(null); router.refresh(); return; }
    const code = r.data?.error?.code as string | undefined, cur = r.data?.error?.params?.current as { to: string[]; cc: string[]; subject: string; body: string; hash: string } | undefined;
    if ((code === 'changed_read_again' || code === 'signature_changed_show_again') && cur) {
      setTo(cur.to.join(', ')); setCc(cur.cc.join(', ')); setSubject(cur.subject); setBody(cur.body); setHash(cur.hash);
      setNotice({ kind: code === 'changed_read_again' ? 'changed' : 'signature' });
      return;
    }
    if (code === 'footer_changed') { setFooterKey((k) => k + 1); setMsg({ ok: false, text: r.text }); return; }
    if (code === 'sanctions_blocked') { setBlocked((r.data?.error?.params?.hits as SanctionsHit[]) ?? []); return; }
    if (code === 'waiting_for_approval') { setMsg({ ok: false, text: r.text }); router.refresh(); return; }
    setMsg({ ok: false, text: r.text });
  }
  const s = draft.sanctions;
  // round 4.3 (decision 68): an RFQ that came on WhatsApp can have its quotation sent there instead (the same draft; the one Send route)
  const channelSwitch = draft.whatsapp && canEdit && draft.status === 'draft' ? (
    <div className="row-wrap" role="group" aria-label={tr('How the quotation goes')} data-testid="quotation-channel">
      <button type="button" className={`button small${draft.channel !== 'whatsapp' ? ' primary' : ''}`} aria-pressed={draft.channel !== 'whatsapp'} disabled={busy} data-testid="channel-email"
        onClick={() => void call(`/rfqs/${encodeURIComponent(rfqId)}/quotation/channel`, 'PATCH', { channel: 'email' }, down).then((r) => (r.ok ? router.refresh() : setMsg({ ok: false, text: r.text })))}><Icon name="mail" size={16} /><T>By email</T></button>
      <button type="button" className={`button small${draft.channel === 'whatsapp' ? ' primary' : ''}`} aria-pressed={draft.channel === 'whatsapp'} disabled={busy} data-testid="channel-whatsapp"
        onClick={() => void call(`/rfqs/${encodeURIComponent(rfqId)}/quotation/channel`, 'PATCH', { channel: 'whatsapp' }, down).then((r) => (r.ok ? router.refresh() : setMsg({ ok: false, text: r.text })))}><Icon name="send" size={16} /><T>On WhatsApp</T></button>
    </div>
  ) : null;
  if (draft.channel === 'whatsapp' && draft.whatsapp) return <WhatsAppDraft rfqId={rfqId} draft={draft} wa={draft.whatsapp} canEdit={canEdit} channelSwitch={channelSwitch} />;
  return (
    <div className="stack" data-testid="quotation-draft" data-status={draft.status}>
      <h3 style={{ margin: 0 }}><T>The mail to the customer</T></h3>
      {channelSwitch}
      {notice?.kind === 'changed' && <p className="notice" role="alert" data-testid="notice-changed"><T>The message changed after you opened it. Read it again below, then press Send.</T></p>}
      {notice?.kind === 'signature' && <p className="notice" role="alert" data-testid="notice-signature"><T>Your signature was added at the end of the message. Read it again below, then press Send.</T></p>}
      {draft.recipientBasis === 'requester' && <p className="notice" role="status"><T>This goes to the person who asked inside the company, not to the customer.</T></p>}
      <label className="field"><span><T>To</T></span><input className="input" name="quoteTo" dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} disabled={!canEdit} data-testid="draft-to" /></label>
      <label className="field"><span><T>Cc</T></span><input className="input" name="quoteCc" dir="ltr" value={cc} onChange={(e) => setCc(e.target.value)} disabled={!canEdit} data-testid="draft-cc" /></label>
      <label className="field"><span><T>Subject</T></span><input className="input" name="quoteSubject" dir="auto" value={subject} onChange={(e) => setSubject(e.target.value)} disabled={!canEdit} data-testid="draft-subject" /></label>
      <label className="field"><span><T>Text</T></span><textarea className="input" name="quoteBody" dir="auto" rows={12} value={body} onChange={(e) => setBody(e.target.value)} disabled={!canEdit} data-testid="draft-body" /></label>
      <DraftFooter rfqId={rfqId} id={draft.id} canEdit={canEdit && draft.status === 'draft'} reload={footerKey} onState={onFooter} />
      {draft.attachment && <p style={{ margin: 0 }} data-testid="draft-attachment"><Icon name="file" size={16} /> <T>Attached:</T> <Latin>{draft.attachment.filename}</Latin></p>}

      <div className="stack" data-testid="draft-sanctions">
        {s.notScreened && <p className="notice" role="status" data-testid="draft-not-screened"><TD>{s.notScreened}</TD></p>}
        {s.warnings.map((w, i) => <p key={i} className="notice" role="status" data-testid="draft-stale-warning"><T>Warning:</T> <span dir="auto">{w}</span></p>)}
        {blocked && (
          <div className="notice" role="alert" data-testid="draft-blocked">
            <p style={{ margin: 0 }}><b><T>A possible sanctions match must be reviewed before this can be sent.</T></b></p>
            <ul className="plain-list">{blocked.map((h) => <li key={h.id} dir="auto"><Latin>{h.partyName}</Latin> ~ <Latin>{h.entryName}</Latin> (<Latin>{h.listName}</Latin>)</li>)}</ul>
            <a className="task-link" href="#sanc-h" data-testid="draft-review-link"><T>Go to the sanctions check</T></a>
          </div>
        )}
      </div>

      {canEdit ? (
        <div className="row-wrap">
          <button type="button" className="button" disabled={busy || !dirty} data-testid="draft-save" onClick={() => void save()}><T>Save changes</T></button>
          {draft.approval?.blocked
            ? <WaitingForApproval a={draft.approval} />
            : <button type="button" className="button primary" disabled={busy || dirty || !!blocked || footerStale || draft.status !== 'draft'} data-testid="draft-send" onClick={() => void send()}><Icon name="send" /><T>Send</T></button>}
          {dirty && !draft.approval?.blocked && <span className="muted small"><T>Save your changes before you send.</T></span>}
        </div>
      ) : <p className="muted" style={{ margin: 0 }}><T>This RFQ is not yours, so you can read the draft but not send it.</T></p>}
      {msg && <p className={msg.ok ? 'muted' : 'form-error'} role={msg.ok ? 'status' : 'alert'} data-testid="draft-msg">{msg.text}</p>}
      {draft.status === 'failed' && <FailedLine rfqId={rfqId} id={draft.id} />}
      {draft.status === 'sending' && draft.stuck && <StuckSending rfqId={rfqId} id={draft.id} canEdit={canEdit} />}
    </div>
  );
}

/**
 * Round 4.3 (decisions 68 and 69): the quotation as it will go on WhatsApp, EXACTLY: the PDF (the same file as for email), the words and the two buttons "Accept" and "Ask a question". Inside the 24-hour
 * window the person may change the words; outside it only the approved template goes, word for word (with a recorded opt-in, never after STOP). The Send button is the one Send route's.
 */
function WhatsAppDraft({ rfqId, draft, wa, canEdit, channelSwitch }: { rfqId: string; draft: DraftView; wa: NonNullable<DraftView['whatsapp']>; canEdit: boolean; channelSwitch: React.ReactNode }) {
  const tr = useTr();
  const router = useRouter();
  const [body, setBody] = useState(wa.body);
  const [hash, setHash] = useState(draft.hash);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Said>(null);
  const [asking, setAsking] = useState<PendingChoice[] | null>(null);
  const down = tr('The service is not answering. Try again in a moment.');
  const dirty = body !== wa.body;
  const editable = canEdit && draft.status === 'draft' && wa.as === 'free';
  const w = windowLine(wa.window);
  // ask-once choice 11 (decision 69): the WhatsApp follow-up, asked inline the first time the person sends a quotation on WhatsApp (off by default; it never holds the Send)
  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await apiFetch('/me/choices/pending?keys=whatsapp_follow_up').catch(() => null);
      if (!live || !r?.ok) return;
      const p = (await r.json()) as PendingAnswer;
      if (p.choices.length) setAsking(p.choices);
    })();
    return () => { live = false; };
  }, []);
  async function save() {
    setBusy(true); setMsg(null);
    const r = await call(`/rfqs/${encodeURIComponent(rfqId)}/quotation/message`, 'PATCH', { waBody: body }, down);
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.text });
    setHash(r.data.hash); setMsg({ ok: true, text: tr('Saved') }); router.refresh();
  }
  async function send() {
    setBusy(true); setMsg(null);
    const r = await call(`/rfqs/${encodeURIComponent(rfqId)}/messages/${encodeURIComponent(draft.id)}/send`, 'POST', { content_hash: hash }, down);
    setBusy(false);
    if (r.ok) { router.refresh(); return; }
    setMsg({ ok: false, text: r.text });
    if (r.data?.error?.code === 'waiting_for_approval') router.refresh();
  }
  return (
    <div className="stack" data-testid="quotation-draft" data-status={draft.status} data-channel="whatsapp">
      <h3 style={{ margin: 0 }}><T>The message to the customer on WhatsApp</T></h3>
      {channelSwitch}
      <p className="small" style={{ margin: 0 }} data-testid="wa-preview-to"><T>To:</T> <T>WhatsApp</T>{wa.numberLast4 && <> <bdi dir="ltr">+••• {wa.numberLast4}</bdi></>}</p>
      <p className={`small ${wa.window.open ? '' : 'muted'}`} style={{ margin: 0 }} data-testid="wa-preview-window"><Icon name="clock" size={14} /> <TD vars={w.vars}>{w.text}</TD></p>
      <div className="wa-preview" data-testid="wa-preview">
        <p className="small muted" style={{ margin: 0 }}><T>Exactly as it will be sent:</T></p>
        {draft.attachment && <p style={{ margin: 0 }} data-testid="wa-preview-document"><Icon name="file" size={16} /> <Latin>{draft.attachment.filename}</Latin></p>}
        {editable
          ? <label className="field"><span className="visually-hidden"><T>Text</T></span><textarea className="input" rows={3} dir="auto" value={body} onChange={(e) => setBody(e.target.value)} data-testid="wa-preview-body" /></label>
          : <p style={{ margin: 0, whiteSpace: 'pre-wrap' }} dir="auto" data-testid="wa-preview-body">{wa.as === 'template' ? wa.templateWords ?? body : body}</p>}
        <div className="row-wrap" data-testid="wa-preview-buttons">{wa.buttons.map((b) => <span key={b} className="wa-button" data-testid="wa-preview-button"><Latin>{b}</Latin></span>)}</div>
        {wa.as === 'template' && <p className="small muted" style={{ margin: 0 }} data-testid="wa-preview-template"><T>The 24-hour window is closed, so the approved template goes, word for word.</T></p>}
      </div>
      {wa.refusal && <p className="notice" role="status" data-testid="wa-preview-refusal"><TD>{REFUSAL_WORDS[wa.refusal]}</TD></p>}
      {asking && <AskOnce inline choices={asking} onDone={() => setAsking(null)} />}
      {canEdit ? (
        <div className="row-wrap">
          {editable && <button type="button" className="button" disabled={busy || !dirty} data-testid="draft-save" onClick={() => void save()}><T>Save changes</T></button>}
          {draft.approval?.blocked
            ? <WaitingForApproval a={draft.approval} />
            : <button type="button" className="button primary" disabled={busy || dirty || !!wa.refusal || draft.status !== 'draft'} data-testid="draft-send" onClick={() => void send()}><Icon name="send" /><T>Send</T></button>}
        </div>
      ) : <p className="muted" style={{ margin: 0 }}><T>This RFQ is not yours, so you can read the draft but not send it.</T></p>}
      {msg && <p className={msg.ok ? 'muted' : 'form-error'} role={msg.ok ? 'status' : 'alert'} data-testid="draft-msg">{msg.text}</p>}
      {draft.status === 'failed' && <FailedLine rfqId={rfqId} id={draft.id} />}
    </div>
  );
}

/** Where the Send button would be, while a manager's approval is missing. The quotation is ready; the person presses Send once it is approved. */
function WaitingForApproval({ a }: { a: NonNullable<DraftView['approval']> }) {
  return (
    <p className="notice info" role="status" data-testid="draft-waiting-approval" data-code={a.code ?? ''} style={{ margin: 0 }}>
      <Icon name="clock" size={16} />{' '}
      {a.code === 'approval_declined' ? <T>The manager declined this as it is. Change the terms and make the quotation again, or ask the manager again with a note on this page.</T>
        : a.code === 'approval_not_asked' ? <T>The manager has not been asked yet. Use “Ask the manager to approve” on this page.</T>
        : <T vars={{ name: a.waitingFor ?? '' }}>{'Waiting for approval by {name}'}</T>}
    </p>
  );
}

function FailedLine({ rfqId, id }: { rfqId: string; id: string }) {
  const router = useRouter();
  const tr = useTr();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="stack" data-testid="draft-failed">
      <p className="form-error" role="alert"><T>The mail was not sent. It may or may not have reached the recipient: decide whether to try again.</T></p>
      <button type="button" className="button" data-testid="draft-reopen" onClick={() => void call(`/rfqs/${encodeURIComponent(rfqId)}/messages/${encodeURIComponent(id)}/reopen`, 'POST', undefined, tr('The service is not answering. Try again in a moment.')).then((r) => (r.ok ? router.refresh() : setMsg(r.text)))}><T>Open it again</T></button>
      {msg && <span className="form-error">{msg}</span>}
    </div>
  );
}
