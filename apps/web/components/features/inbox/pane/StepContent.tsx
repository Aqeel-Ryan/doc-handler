'use client';
import { useState } from 'react';
import type { StepKey } from '@/lib/pane';
import { worksRfqs } from '@/lib/roles';
import { T } from '@/components/T';
import { Icon } from '@/components/ui';
import { CheckRequest } from '@/components/features/rfqs/CheckRequest';
import { CargoFlags } from '@/components/features/rfqs/CargoFlags';
import { RfqParties } from '@/components/features/rfqs/RfqParties';
import { RfqEdit } from '@/components/features/rfqs/RfqEdit';
import { NeedsConfirm } from '@/components/features/rfqs/NeedsConfirm';
import { Drafts } from '@/components/features/rfqs/Drafts';
import { Sourcing } from '@/components/features/sourcing/Sourcing';
import { ReviewPrice } from '@/components/features/compare/ReviewPrice';
import { Quotation } from '@/components/features/quotation/Quotation';
import { SanctionsReview } from '@/components/features/sanctions/SanctionsReview';
import { ApprovalCard } from '@/components/features/approvals/ApprovalCard';
import { LclDigestAsk } from '@/components/features/choices/LclDigestAsk';
import { CustomerAnswer } from '@/components/features/answers/CustomerAnswer';
import { Outcome } from '@/components/features/outcome/Outcome';
import { BookingCard } from '@/components/features/booking/BookingCard';
import { ColleaguePanel } from '@/components/features/colleague/ColleaguePanel';
import { About } from './About';
import { Lanes } from '@/components/features/rfqs/Lanes';
import type { InboxPanelRfq } from '@/lib/inbox';
import type { PaneData } from './usePaneData';

/**
 * One step's content: the SAME components the old pages showed (decision 23's merged checks and one-button steps, unchanged), calling the same server routes. Every refusal a route gives (the 15 inventory
 * checks among them) is shown by the component that made the call, in the same words. Nothing here sends anything by itself (decision 5): every Send is a person's press on a draft.
 */
export function StepContent({ step, data, onStep, panel, manageOutcome, workKey = '' }: { step: StepKey; data: PaneData; panel: InboxPanelRfq; manageOutcome: boolean; onStep: (s: StepKey) => void; /** The server's work of this RFQ (step and tag): the parts that read for themselves (the customer's answer, the colleague's) read again when it changes, a mail that came in say. */ workKey?: string }) {
  const [editing, setEditing] = useState(false);
  const d = data.detail;
  if (!d) return null;
  const { rfq } = d;
  const me = data.me?.user;
  const canDecide = !!me && worksRfqs(me) && me.sanctionsReviewer;
  // read again when the parties change, and when anything new is on the timeline (as on the old RFQ page: a send the check stopped screens the RFQ)
  const sanctions = <SanctionsReview key={`${(d.parties ?? []).map((p) => `${p.role}:${p.name}:${p.country ?? ''}`).join('|')}#${d.timeline.length}`} rfqId={rfq.id} canDecide={canDecide} />;
  const approvals = data.approvals ? <ApprovalCard rfqId={rfq.id} state={data.approvals} canEdit={rfq.canEdit} /> : null;
  const colleague = <ColleaguePanel key={`col:${workKey}`} rfqId={rfq.id} canEdit={rfq.canEdit} />;
  const draftMessages = d.messages.filter((m) => m.kind !== 'quotation' && m.kind !== 'colleague_question');
  const drafts = <Drafts rfqId={rfq.id} messages={draftMessages} customer={rfq.customer?.name ?? null} requestedBy={rfq.requestedBy?.name ?? rfq.requestedBy?.email ?? null} canEdit={rfq.canEdit} />;
  const sourcing = data.sourcing ? <Sourcing rfqId={rfq.id} canEdit={rfq.canEdit} data={data.sourcing} missing={[]} partners={data.partners ?? []} comparison={step === 'compare'} /> : null;
  const quotation = data.quotation?.quotation ? <Quotation rfqId={rfq.id} canEdit={rfq.canEdit} data={data.quotation} /> : null;
  // the server lists the LCL question as pending only once this person has made a quotation on an LCL lane (decision 50): until then it shows nothing. It is asked on whichever step the
  // LCL RFQ is (the old price page asked it on any LCL RFQ of hers)
  const lcl = rfq.canEdit && d.lanes.some((l) => l.mode === 'LCL') ? <LclDigestAsk /> : null;
  const outcome = data.outcome ? <Outcome rfqId={rfq.id} data={data.outcome} /> : null;
  const bookingPhase = step === 'won_protection' ? 'protection' : step === 'won_booking' ? 'booking' : 'handover';
  const booking = data.booking?.rfqStatus === 'won' ? <BookingCard rfqId={rfq.id} data={data.booking} phase={bookingPhase} /> : null;
  // the customer's answer (decision 53, the questions and a change asked for): on whichever step the work is, while one waits (it shows nothing when there is none). Before a quotation was sent the tag
  // "Needs you: the customer answered" leaves the step where it was, so the answer has to be there too.
  const answer = <CustomerAnswer key={`ans:${workKey}`} rfqId={rfq.id} canEdit={rfq.canEdit} />;
  // door to door asked and no Incoterm yet: the prices are compared on the freight only, so the question stays in sight while the price is being made (decision 80)
  const stillToConfirm = <NeedsConfirm rfq={rfq} lane={undefined} quotationSent={d.quotationSent === true} onEdit={() => onStep('check_request')} />;
  const parties = <RfqParties rfqId={rfq.id} parties={d.parties ?? []} canEdit={rfq.canEdit} />;

  // what "Review the price" said before a quotation can be drafted: the name or the address is not confirmed yet; the place to confirm it is the first step, in this same pane
  const owed = (d.readiness?.quotation.missing ?? []).filter((m) => m.field === 'customer_name');
  const addressOpen = step === 'send_quotation' && !!rfq.customerAddress?.address && !rfq.customerAddress.confirmed;
  const checkOwed = (owed.length > 0 || addressOpen) ? (
    <div className="notice" data-testid="check-owed" role="status">
      {owed.length > 0 && <p style={{ margin: 0 }}><T>The customer name is not confirmed yet. A quotation cannot be drafted until it is.</T></p>}
      {addressOpen && <p style={{ margin: 0 }}><T>The customer address is not confirmed yet. The quotation cannot be sent to it until it is.</T></p>}
      <p style={{ margin: '4px 0 0' }}><button type="button" className="pane-link task-link" onClick={() => onStep('check_request')} data-testid="to-check-owed"><T>Confirm it on Check the request</T></button></p>
    </div>
  ) : null;
  const received = (data.sourcing?.quotes ?? []).filter((q) => q.status === 'received');
  const review = <ReviewPrice rfqId={rfq.id} canEdit={rfq.canEdit} comparison={data.comparison ?? null} margin={data.margin ?? null} quotation={data.quotation ?? null} quotes={received} />;

  if (rfq.status === 'paused') return <div className="pane-step" data-testid="pane-paused">{answer}{sanctions}{outcome}</div>;

  switch (step) {
    case 'check_request': {
      const started = (data.sourcing?.requests?.length ?? 0) > 0 || (!!data.sourcing && data.sourcing.stage !== 'new');   // the partners were asked (or the RFQ is past that step)
      const missing = d.readiness?.partnerRequests.missing ?? [];
      const dupe = missing.some((item) => item.field === 'duplicate') ? rfq.possibleDuplicateOf : null;
      return (
        <div className="pane-step" data-testid="check-request-page">
          {answer}
          {dupe && (
            <div className="notice" data-testid="duplicate-note" role="status">
              <T vars={{ ref: dupe.reference }}>{'Possible duplicate of {ref}: same customer, route and shipment within 14 days. Freight partners are not asked until you decide.'}</T>{' '}
              {dupe.assigneeName
                ? <span data-testid="duplicate-assignee"><T vars={{ name: dupe.assigneeName }}>{'It is with {name}.'}</T></span>
                : <span data-testid="duplicate-assignee"><T>Nobody has it yet.</T></span>}
            </div>
          )}
          {!started && <NeedsConfirm rfq={rfq} lane={d.lanes[0]} quotationSent={d.quotationSent === true} onEdit={() => { setEditing(true); setTimeout(() => document.getElementById('edit-h')?.scrollIntoView({ block: 'start' }), 60); }} />}
          <CheckRequest rfq={rfq} imageRead={d.imageRead ?? null} missing={started ? [] : missing} quotationSent={d.quotationSent === true} started={started}
            requestDetails={<About p={panel} defaultOpen expanded={editing}>
              <Lanes rfqId={rfq.id} canEdit={rfq.canEdit} lanes={d.lanes} reviews={d.reviews ?? []} quotationSent={d.quotationSent === true} transshipment="" />
              <RfqEdit detail={d} open={editing} onToggle={() => setEditing((value) => !value)} />
            </About>}
            confirmations={d.confirmations ?? []} sameAs={data.sameAs ?? []} suggestions={data.suggestions?.items ?? []} onFixDetails={() => setEditing(true)} />
          {sanctions}
          {draftMessages.length > 0 && drafts}
          <details className="pane-secondary">
            <summary><T>Details</T></summary>
            <div className="pane-step">
              <CargoFlags rfqId={rfq.id} canEdit={rfq.canEdit} />
              {colleague}
            </div>
          </details>
        </div>
      );
    }
    case 'ask_partners':
      // the same line "Looks right" gave on the step before: the pane moved on to the drafts, so it says here what was done and what is next (nothing was sent)
      return (
        <div className="pane-step" data-testid="pane-ask-partners">
          {answer}
          {(data.sourcing?.requests?.length ?? 0) > 0 && <p className="status-line ok" role="status" data-testid="asked-partners"><Icon name="check" size={18} /><T>Review the partner requests and send the drafts.</T></p>}
          {sanctions}{sourcing}{colleague}
        </div>
      );
    case 'compare':
      return (
        <div className="pane-step" data-testid="review-price-page">
          {answer}
          {checkOwed}
          {stillToConfirm}
          {review}
          {sourcing}
          {sanctions}
          {colleague}
        </div>
      );
    case 'price_quotation':
      return <div className="pane-step" data-testid="review-price-page">{answer}{checkOwed}{stillToConfirm}{review}{sanctions}{approvals}{colleague}</div>;
    case 'send_quotation':
      return <div className="pane-step" data-testid="pane-send-quotation">{answer}{checkOwed}{approvals}{sanctions}{quotation}{lcl}</div>;
    case 'after_send':
      return <div className="pane-step" data-testid="pane-after-send">{answer}{!manageOutcome && outcome}{quotation}{drafts}{colleague}</div>;
    case 'won_protection':
    case 'won_booking':
    case 'won_handover':
      return <div className="pane-step" data-testid={`pane-${step.replace('_', '-')}`}>{step === 'won_booking' && parties}{booking}{step !== 'won_handover' && sanctions}{approvals}</div>;
    case 'closed':
      return <div className="pane-step" data-testid="pane-closed">{outcome}{booking}</div>;
  }
}
