'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useState } from 'react';
import { apiFetch, errorInfo, json } from '@/lib/client';
import { checkBody, initialAnswers, openCargoChecks, type CheckAnswers, type Refusal } from '@/lib/check';
import type { AutoConfirmation, ImageReadView, LaneReviewView, RfqDetail, RfqLane, Sourcing as SourcingData } from '@/lib/types';
import { Card } from '@/components/ui';
import { Suggestions } from '@/components/features/sourcing/Sourcing';
import { T, useTr } from '@/components/T';
import { AddressConfirm, CustomerPick, NameConfirm, Readiness } from './RfqActions';
import { ImageRead } from './ImageRead';
import { CargoQuestions } from './CargoQuestions';
import { Lanes } from './Lanes';
import { LooksRight } from './LooksRight';
import { ConfirmationTags, SameAs } from './AutoAnswers';
import { RecommendedList } from '@/components/features/learning/Recommended';
import type { SuggestionItem } from '@/lib/learning';

/**
 * "CHECK THE REQUEST" (decision 23, merge 1): who the customer is, the customer's name and address in ONE confirmation, what was read from an image, the places, the duplicate decision, and then ONE button.
 * Each answer is an act of the person (a choice, a tick, a typed correction, a note) and nothing starts answered. The answers are only held here; "Looks right, ask the partners" posts them all in one request
 * (POST /rfqs/:id/check-request), the server checks each in one transaction, and a refusal is shown beside the answer it names.
 */
export function CheckRequest({ rfq, imageRead, missing, lanes, reviews, quotationSent, started, sourcing, confirmations = [], sameAs = [], suggestions = [] }: {
  /** What the server filled in from earlier reviews (decision 46): shown marked "recommended", accepted by the one button, an Edit button on each. */
  suggestions?: SuggestionItem[];
  confirmations?: AutoConfirmation[]; sameAs?: Array<{ id: string; reference: string; origin: string | null; destination: string | null; mode: string | null }>;
  rfq: RfqDetail['rfq']; imageRead: ImageReadView | null; missing: Array<{ field: string; text: string }>; lanes: RfqLane[]; reviews: LaneReviewView[]; quotationSent: boolean; started: boolean; sourcing: SourcingData | null;
}) {
  const tr = useTr();
  const router = useRouter();
  const [a, setA] = useState<CheckAnswers>(() => initialAnswers(rfq.customer?.name ?? '', imageRead));
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [partnerIds, setPartnerIds] = useState<string[]>([]);
  const [notApplied, setNotApplied] = useState(0);   // recommended values the server did not apply (the entry changed since they were shown ...): said, not hidden
  const [edited, setEdited] = useState<string[]>([]);   // recommended fields the person took into their own hands (Edit)
  const need = rfq.customerPickNeeded;
  const image = imageRead && !imageRead.confirmed ? imageRead : null;
  const nameOpen = !!rfq.customer && rfq.customer.nameConfirmed === false;
  const addressOpen = !!rfq.customerAddress && !!rfq.customerAddress.address && !rfq.customerAddress.confirmed;
  const dupe = missing.some((m) => m.field === 'duplicate');
  // round 5.0: an open dangerous-goods or temperature check (the two readings did not agree) is answered here before the partners are asked
  const cargoOpen = openCargoChecks(started ? [] : rfq.flags);
  const cargoAsk = cargoOpen.dg || cargoOpen.reefer;
  const open = suggestions.filter((i) => !edited.includes(i.target));
  const body = (start: boolean, accept = false) => checkBody(a, { image, start, needContact: need === 'contact', partnerIds, cargoOpen, accept: accept && open.length > 0, edited });
  const pending = Object.keys(body(false)).length > 0;
  function edit(i: SuggestionItem) {
    setEdited((e) => [...e, i.target]);
    if (i.kind === 'customer_name') setA((x) => ({ ...x, name: { mode: 'edit', text: i.display } }));
  }

  async function post(start: boolean) {
    setBusy(true); setRefusal(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfq.id)}/check-request`, json('POST', body(start, true))).catch(() => null);
    setBusy(false);
    if (!r) return setRefusal({ answer: null, text: tr('The service is not answering. Try again in a moment.') });
    if (!r.ok) { const e = await errorInfo(r); return setRefusal({ answer: typeof e.params.answer === 'string' ? e.params.answer : null, text: e.text }); }
    const out = (await r.json().catch(() => ({}))) as { notApplied?: number };
    setNotApplied(out.notApplied ?? 0);
    router.refresh();
  }

  return (
    <>
      {rfq.heldReason && <div className="notice" data-testid="held-reason" role="status">{rfq.heldReason}</div>}
      <ConfirmationTags rfqId={rfq.id} canEdit={rfq.canEdit} items={confirmations} />
      {!started && rfq.canEdit && !quotationSent && <SameAs rfqId={rfq.id} sources={sameAs} />}
      {notApplied > 0 && <p className="notice" role="status" data-testid="recommended-not-applied">{notApplied === 1 ? <T>1 recommended value was not applied. Check it below.</T> : <T vars={{ n: notApplied }}>{'{n} recommended values were not applied. Check them below.'}</T>}</p>}
      {/* an image word is drawn in the image panel's "From earlier reviews" group (the three groups, plan 3.8), not twice */}
      <RecommendedList rfqId={rfq.id} items={suggestions} canEdit={rfq.canEdit} edited={new Set(edited)} onEdit={edit} editHref={(i) => (i.kind === 'place' ? '#edit-h' : null)} hide={(i) => !!image && i.kind === 'image_words'} />
      {need && <CustomerPick need={need} customer={rfq.customer} value={a.customer} onChange={(customer) => setA((x) => ({ ...x, customer }))} refusal={refusal} />}
      {nameOpen && <NameConfirm name={rfq.customer!.name} source={rfq.customer!.nameSource} canEdit={rfq.canEdit} value={a.name} onChange={(name) => setA((x) => ({ ...x, name }))} refusal={refusal} />}
      {rfq.customerAddress && <AddressConfirm view={rfq.customerAddress} canEdit={rfq.canEdit} value={a.address} onChange={(address) => setA((x) => ({ ...x, address }))} refusal={refusal} />}
      {imageRead && <ImageRead rfqId={rfq.id} view={imageRead} canEdit={rfq.canEdit} value={a.image} onChange={(img) => setA((x) => ({ ...x, image: img }))} refusal={refusal} memory={open.filter((i) => i.kind === 'image_words')} onEdit={edit} />}
      {cargoAsk && <CargoQuestions flags={rfq.flags} canEdit={rfq.canEdit} value={a.cargo} onChange={(cargo) => setA((x) => ({ ...x, cargo }))} refusal={refusal} />}
      {missing.length > 0 && <Readiness missing={missing} canEdit={rfq.canEdit} note={a.note} onNote={(note) => setA((x) => ({ ...x, note }))} refusal={refusal} fixHref="#edit-h" />}
      <Lanes rfqId={rfq.id} canEdit={rfq.canEdit} lanes={lanes} reviews={reviews} quotationSent={quotationSent} transshipment="" />
      {!started && sourcing && (
        <Card as="section" className="section-card" aria-labelledby="who-ask-h" data-testid="who-to-ask">
          <h2 id="who-ask-h" className="visually-hidden"><T>Who to ask</T></h2>
          <Suggestions rfqId={rfq.id} canEdit={rfq.canEdit} suggestions={sourcing.suggestions} lanes={sourcing.lanes ?? []} missing={[]} onChosen={setPartnerIds} />
        </Card>
      )}
      <LooksRight canEdit={rfq.canEdit} started={started} busy={busy} pending={(pending && (nameOpen || addressOpen || !!image || !!need || dupe || cargoAsk)) || open.length > 0} onGo={() => void post(true)} onSave={() => void post(false)} refusal={refusal} />
      <p className="muted small" style={{ margin: 0 }}>{dupe || nameOpen || addressOpen || image || need || cargoAsk ? <T>Each answer above is yours to give: nothing is answered for you.</T> : null}</p>
    </>
  );
}
