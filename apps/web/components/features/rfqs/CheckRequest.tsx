'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useState } from 'react';
import { apiFetch, errorInfo, json } from '@/lib/client';
import { checkBody, initialAnswers, openCargoChecks, type CheckAnswers, type Refusal } from '@/lib/check';
import type { AutoConfirmation, ImageReadView, RfqDetail } from '@/lib/types';
import { T, useTr } from '@/components/T';
import { AddressConfirm, CustomerPick, NameConfirm, Readiness } from './RfqActions';
import { ImageRead } from './ImageRead';
import { CargoQuestions } from './CargoQuestions';
import { LooksRight } from './LooksRight';
import { ConfirmationTags, SameAs } from './AutoAnswers';
import { RecommendedList } from '@/components/features/learning/Recommended';
import type { SuggestionItem } from '@/lib/learning';

/**
 * "CHECK THE REQUEST" (decision 23, merge 1): who the customer is, the customer's name and address in ONE confirmation, what was read from an image, the places, the duplicate decision, and then ONE button.
 * Each answer is an act of the person (a choice, a tick, a typed correction, a note) and nothing starts answered. The answers are only held here; "Looks right, ask the partners" posts them all in one request
 * (POST /rfqs/:id/check-request), the server checks each in one transaction, and a refusal is shown beside the answer it names.
 */
export function CheckRequest({ rfq, imageRead, missing, requestDetails, quotationSent, started, confirmations = [], sameAs = [], suggestions = [], onFixDetails }: {
  /** What the server filled in from earlier reviews (decision 46): shown marked "recommended", accepted by the one button, an Edit button on each. */
  suggestions?: SuggestionItem[];
  onFixDetails?: () => void;
  confirmations?: AutoConfirmation[]; sameAs?: Array<{ id: string; reference: string; origin: string | null; destination: string | null; mode: string | null }>;
  rfq: RfqDetail['rfq']; imageRead: ImageReadView | null; missing: Array<{ field: string; text: string }>; requestDetails: React.ReactNode; quotationSent: boolean; started: boolean;
}) {
  const tr = useTr();
  const router = useRouter();
  /** "Not an RFQ": a mail that was taken for a request and is not one is taken back (nothing has gone out yet). */
  async function notRfq() {
    if (!window.confirm(tr('This is not an RFQ? It is closed, and the mail goes back to being ordinary mail.'))) return;
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfq.id)}/not-an-rfq`, json('POST')).catch(() => null);
    if (!r || !r.ok) { window.alert(r ? await errorInfo(r).then((e) => e.text).catch(() => tr('This could not be undone.')) : tr('The service is not answering. Try again in a moment.')); return; }
    router.push('/inbox');
  }
  const [a, setA] = useState<CheckAnswers>(() => initialAnswers(rfq.customer?.name ?? '', imageRead));
  const [busy, setBusy] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [savedNameFor, setSavedNameFor] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [notApplied, setNotApplied] = useState(0);   // recommended values the server did not apply (the entry changed since they were shown ...): said, not hidden
  const [edited, setEdited] = useState<string[]>([]);   // recommended fields the person took into their own hands (Edit)
  const need = rfq.customerPickNeeded;
  const image = imageRead && !imageRead.confirmed ? imageRead : null;
  const nameOpen = !!rfq.customer && rfq.customer.nameConfirmed === false && savedNameFor !== rfq.customer.id;
  const addressOpen = !!rfq.customerAddress && !!rfq.customerAddress.address && !rfq.customerAddress.confirmed;
  const dupe = missing.some((m) => m.field === 'duplicate');
  // round 5.0: an open dangerous-goods or temperature check (the two readings did not agree) is answered here before the partners are asked
  const cargoOpen = openCargoChecks(started ? [] : rfq.flags);
  const cargoAsk = cargoOpen.dg || cargoOpen.reefer;
  const open = suggestions.filter((i) => !edited.includes(i.target));
  const body = (confirm: boolean, accept = false) => ({
    ...checkBody(a, { image, start: false, needContact: need === 'contact', cargoOpen, accept: accept && open.length > 0, edited }),
    ...(confirm ? { confirm: true } : {}),
  });
  const pending = Object.keys(body(false)).length > 0;
  function edit(i: SuggestionItem) {
    setEdited((e) => [...e, i.target]);
    if (i.kind === 'customer_name') setA((x) => ({ ...x, name: { mode: 'edit', text: i.display } }));
  }

  async function saveName(corrected?: string) {
    if (!rfq.customer || savingName || busy) return;
    if (corrected === undefined) setA((previous) => ({ ...previous, name: { ...previous.name, mode: 'ok' } }));
    setSavingName(true); setRefusal(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfq.id)}/customer-name`, json('POST', corrected === undefined ? {} : { name: corrected.trim() })).catch(() => null);
    setSavingName(false);
    if (!r?.ok) {
      if (corrected === undefined) setA((previous) => ({ ...previous, name: { ...previous.name, mode: 'none' } }));
      setRefusal({ answer: 'name', text: r ? (await errorInfo(r)).text : tr('The service is not answering. Try again in a moment.') });
      return;
    }
    setSavedNameFor(rfq.customer.id);
    setA((previous) => ({ ...previous, name: { mode: 'none', text: corrected?.trim() ?? rfq.customer!.name } }));
    router.refresh();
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
      {rfq.heldReason && need && <div className="notice" data-testid="held-reason" role="status">{rfq.heldReason}</div>}
      {notApplied > 0 && <p className="notice" role="status" data-testid="recommended-not-applied">{notApplied === 1 ? <T>1 recommended value was not applied. Check it below.</T> : <T vars={{ n: notApplied }}>{'{n} recommended values were not applied. Check them below.'}</T>}</p>}
      {cargoAsk && <CargoQuestions flags={rfq.flags} canEdit={rfq.canEdit} value={a.cargo} onChange={(cargo) => setA((x) => ({ ...x, cargo }))} refusal={refusal} />}
      {missing.length > 0 && <Readiness missing={missing} canEdit={rfq.canEdit} note={a.note} onNote={(note) => setA((x) => ({ ...x, note }))} refusal={refusal} fixHref={rfq.canEdit ? "#edit-h" : undefined} onFix={onFixDetails} />}
      {need && <CustomerPick need={need} customer={rfq.customer} value={a.customer} onChange={(customer) => setA((x) => ({ ...x, customer }))} refusal={refusal} />}
      {nameOpen && <NameConfirm name={rfq.customer!.name} source={rfq.customer!.nameSource} canEdit={rfq.canEdit} value={a.name} onChange={(name) => setA((x) => ({ ...x, name }))} refusal={refusal}
        busy={savingName || busy} onConfirm={() => void saveName()} onSave={() => void saveName(a.name.text)} />}
      {rfq.customerAddress && <AddressConfirm view={rfq.customerAddress} canEdit={rfq.canEdit} value={a.address} onChange={(address) => setA((x) => ({ ...x, address }))} refusal={refusal} />}
      {imageRead && <ImageRead rfqId={rfq.id} view={imageRead} canEdit={rfq.canEdit} value={a.image} onChange={(img) => setA((x) => ({ ...x, image: img }))} refusal={refusal} memory={open.filter((i) => i.kind === 'image_words')} onEdit={edit} />}
      {/* an image word is drawn in the image panel's "From earlier reviews" group (the three groups, plan 3.8), not twice */}
      <RecommendedList rfqId={rfq.id} items={suggestions} canEdit={rfq.canEdit} edited={new Set(edited)} onEdit={edit} editHref={(i) => (i.kind === 'place' ? '#edit-h' : null)} hide={(i) => !!image && i.kind === 'image_words'} />
      {requestDetails}
      <LooksRight canEdit={rfq.canEdit} started={started} busy={busy || savingName} pending={(pending && (nameOpen || addressOpen || !!image || !!need || dupe || cargoAsk)) || open.length > 0} onGo={() => void post(true)} onSave={() => void post(false)} onNotRfq={() => void notRfq()} refusal={refusal} />
      <ConfirmationTags rfqId={rfq.id} canEdit={rfq.canEdit} items={confirmations} />
      {!started && rfq.canEdit && !quotationSent && <SameAs rfqId={rfq.id} sources={sameAs} />}
    </>
  );
}
