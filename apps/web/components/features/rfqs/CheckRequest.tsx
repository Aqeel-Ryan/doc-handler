'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorInfo, json } from '@/lib/client';
import { checkBody, initialAnswers, type CheckAnswers, type Refusal } from '@/lib/check';
import type { AutoConfirmation, ImageReadView, LaneReviewView, RfqDetail, RfqLane, Sourcing as SourcingData } from '@/lib/types';
import { Card } from '@/components/ui';
import { Suggestions } from '@/components/features/sourcing/Sourcing';
import { T, useTr } from '@/components/T';
import { AddressConfirm, CustomerPick, NameConfirm, Readiness } from './RfqActions';
import { ImageRead } from './ImageRead';
import { Lanes } from './Lanes';
import { LooksRight } from './LooksRight';
import { ConfirmationTags, SameAs } from './AutoAnswers';

/**
 * "CHECK THE REQUEST" (decision 23, merge 1): who the customer is, the customer's name and address in ONE confirmation, what was read from an image, the places, the duplicate decision, and then ONE button.
 * Each answer is an act of the person (a choice, a tick, a typed correction, a note) and nothing starts answered. The answers are only held here; "Looks right, ask the partners" posts them all in one request
 * (POST /rfqs/:id/check-request), the server checks each in one transaction, and a refusal is shown beside the answer it names.
 */
export function CheckRequest({ rfq, imageRead, missing, lanes, reviews, quotationSent, started, sourcing, confirmations = [], sameAs = [] }: {
  confirmations?: AutoConfirmation[]; sameAs?: Array<{ id: string; reference: string; origin: string | null; destination: string | null; mode: string | null }>;
  rfq: RfqDetail['rfq']; imageRead: ImageReadView | null; missing: Array<{ field: string; text: string }>; lanes: RfqLane[]; reviews: LaneReviewView[]; quotationSent: boolean; started: boolean; sourcing: SourcingData | null;
}) {
  const tr = useTr();
  const router = useRouter();
  const [a, setA] = useState<CheckAnswers>(() => initialAnswers(rfq.customer?.name ?? '', imageRead));
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [partnerIds, setPartnerIds] = useState<string[]>([]);
  const need = rfq.customerPickNeeded;
  const image = imageRead && !imageRead.confirmed ? imageRead : null;
  const nameOpen = !!rfq.customer && rfq.customer.nameConfirmed === false;
  const addressOpen = !!rfq.customerAddress && !!rfq.customerAddress.address && !rfq.customerAddress.confirmed;
  const dupe = missing.some((m) => m.field === 'duplicate');
  const body = (start: boolean) => checkBody(a, { image, start, needContact: need === 'contact', partnerIds });
  const pending = Object.keys(body(false)).length > 0;

  async function post(start: boolean) {
    setBusy(true); setRefusal(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfq.id)}/check-request`, json('POST', body(start))).catch(() => null);
    setBusy(false);
    if (!r) return setRefusal({ answer: null, text: tr('The service is not answering. Try again in a moment.') });
    if (!r.ok) { const e = await errorInfo(r); return setRefusal({ answer: typeof e.params.answer === 'string' ? e.params.answer : null, text: e.text }); }
    router.refresh();
  }

  return (
    <>
      {rfq.heldReason && <div className="notice" data-testid="held-reason" role="status">{rfq.heldReason}</div>}
      <ConfirmationTags rfqId={rfq.id} canEdit={rfq.canEdit} items={confirmations} />
      {!started && rfq.canEdit && !quotationSent && <SameAs rfqId={rfq.id} sources={sameAs} />}
      {need && <CustomerPick need={need} customer={rfq.customer} value={a.customer} onChange={(customer) => setA((x) => ({ ...x, customer }))} refusal={refusal} />}
      {nameOpen && <NameConfirm name={rfq.customer!.name} source={rfq.customer!.nameSource} canEdit={rfq.canEdit} value={a.name} onChange={(name) => setA((x) => ({ ...x, name }))} refusal={refusal} />}
      {rfq.customerAddress && <AddressConfirm view={rfq.customerAddress} canEdit={rfq.canEdit} value={a.address} onChange={(address) => setA((x) => ({ ...x, address }))} refusal={refusal} />}
      {imageRead && <ImageRead rfqId={rfq.id} view={imageRead} canEdit={rfq.canEdit} value={a.image} onChange={(img) => setA((x) => ({ ...x, image: img }))} refusal={refusal} />}
      {missing.length > 0 && <Readiness missing={missing} canEdit={rfq.canEdit} note={a.note} onNote={(note) => setA((x) => ({ ...x, note }))} refusal={refusal} fixHref={`/rfqs/${rfq.id}#edit`} />}
      <Lanes rfqId={rfq.id} canEdit={rfq.canEdit} lanes={lanes} reviews={reviews} quotationSent={quotationSent} transshipment="" />
      {!started && sourcing && (
        <Card as="section" className="section-card" aria-labelledby="who-ask-h" data-testid="who-to-ask">
          <h2 id="who-ask-h" className="visually-hidden"><T>Who to ask</T></h2>
          <Suggestions rfqId={rfq.id} canEdit={rfq.canEdit} suggestions={sourcing.suggestions} lanes={sourcing.lanes ?? []} missing={[]} onChosen={setPartnerIds} />
        </Card>
      )}
      <LooksRight canEdit={rfq.canEdit} started={started} busy={busy} pending={pending && (nameOpen || addressOpen || !!image || !!need || dupe)} onGo={() => void post(true)} onSave={() => void post(false)} refusal={refusal} />
      <p className="muted small" style={{ margin: 0 }}>{dupe || nameOpen || addressOpen || image || need ? <T>Each answer above is yours to give: nothing is answered for you.</T> : null}</p>
    </>
  );
}
