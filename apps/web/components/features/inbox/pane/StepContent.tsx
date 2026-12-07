'use client';
import type { StepKey } from '@/lib/pane';
import { worksRfqs } from '@/lib/roles';
import { T } from '@/components/T';
import { Icon } from '@/components/ui';
import { CheckRequest } from '@/components/features/rfqs/CheckRequest';
import { CargoFlags } from '@/components/features/rfqs/CargoFlags';
import { RfqParties } from '@/components/features/rfqs/RfqParties';
import { RfqEdit } from '@/components/features/rfqs/RfqEdit';
import { Drafts } from '@/components/features/rfqs/Drafts';
import { Lanes } from '@/components/features/rfqs/Lanes';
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
import type { PaneData } from './usePaneData';

/**
 * One step's content: the SAME components the old pages showed (decision 23's merged checks and one-button steps, unchanged), calling the same server routes. Every refusal a route gives (the 15 inventory
 * checks among them) is shown by the component that made the call, in the same words. Nothing here sends anything by itself (decision 5): every Send is a person's press on a draft.
 */
export function StepContent({ step, data, onStep, workKey = '' }: { step: StepKey; data: PaneData; onStep: (s: StepKey) => void; /** The server's work of this RFQ (step and tag): the parts that read for themselves (the customer's answer, the colleague's) read again when it changes, a mail that came in say. */ workKey?: string }) {
  const d = data.detail;
  if (!d) return null;
  const { rfq } = d;
  const me = data.me?.user;
  const canDecide = !!me && worksRfqs(me) && me.sanctionsReviewer;
  // read again when the parties change, and when anything new is on the timeline (as on the old RFQ page: a send the check stopped screens the RFQ)
  const sanctions = <SanctionsReview key={`${(d.parties ?? []).map((p) => `${p.role}:${p.name}:${p.country ?? ''}`).join('|')}#${d.timeline.length}`} rfqId={rfq.id} canDecide={canDecide} />;
  const approvals = data.approvals ? <ApprovalCard rfqId={rfq.id} state={data.approvals} canEdit={rfq.canEdit} /> : null;
  const colleague = <ColleaguePanel key={`col:${workKey}`} rfqId={rfq.id} canEdit={rfq.canEdit} />;
  const drafts = <Drafts rfqId={rfq.id} messages={d.messages.filter((m) => m.kind !== 'quotation' && m.kind !== 'colleague_question')} customer={rfq.customer?.name ?? null} requestedBy={rfq.requestedBy?.name ?? rfq.requestedBy?.email ?? null} canEdit={rfq.canEdit} />;
  const sourcing = data.sourcing ? <Sourcing rfqId={rfq.id} canEdit={rfq.canEdit} data={data.sourcing} missing={[]} partners={data.partners ?? []} /> : null;
  const quotation = data.quotation?.quotation ? <Quotation rfqId={rfq.id} canEdit={rfq.canEdit} data={data.quotation} /> : null;
  // the server lists the LCL question as pending only once this person has made a quotation on an LCL lane (decision 50): until then it shows nothing. It is asked on whichever step the
  // LCL RFQ is (the old price page asked it on any LCL RFQ of hers)
  const lcl = rfq.canEdit && d.lanes.some((l) => l.mode === 'LCL') ? <LclDigestAsk /> : null;
  const outcome = data.outcome ? <Outcome rfqId={rfq.id} data={data.outcome} /> : null;
  const booking = data.booking && data.booking.rfqStatus === 'won' && data.booking.legs.length > 0 ? <BookingCard rfqId={rfq.id} data={data.booking} /> : null;
  // the customer's answer (decision 53, the questions and a change asked for): on whichever step the work is, while one waits (it shows nothing when there is none). Before a quotation was sent the tag
  // "Needs you: the customer answered" leaves the step where it was, so the answer has to be there too.
  const answer = <CustomerAnswer key={`ans:${workKey}`} rfqId={rfq.id} canEdit={rfq.canEdit} />;
  const parties = <RfqParties rfqId={rfq.id} parties={d.parties ?? []} canEdit={rfq.canEdit} />;

  // what "Review the price" said before a quotation can be drafted: the name or the address is not confirmed yet; the place to confirm it is the first step, in this same pane
  const owed = (d.readiness?.quotation.missing ?? []).filter((m) => m.field === 'customer_name');
  const addressOpen = !!rfq.customerAddress && !!rfq.customerAddress.address && !rfq.customerAddress.confirmed;
  const checkOwed = (owed.length > 0 || addressOpen) ? (
    <div className="notice" data-testid="check-owed" role="status">
      {owed.length > 0 && <p style={{ margin: 0 }}><T>The customer name is not confirmed yet. A quotation cannot be drafted until it is.</T></p>}
      {addressOpen && <p style={{ margin: 0 }}><T>The customer address is not confirmed yet. The quotation cannot be sent to it until it is.</T></p>}
      <p style={{ margin: '4px 0 0' }}><button type="button" className="pane-link task-link" onClick={() => onStep('check_request')} data-testid="to-check-owed"><T>Confirm it on Check the request</T></button></p>
    </div>
  ) : null;
  const received = (data.sourcing?.quotes ?? []).filter((q) => q.status === 'received');
  const review = <ReviewPrice rfqId={rfq.id} canEdit={rfq.canEdit} comparison={data.comparison ?? null} margin={data.margin ?? null} quotation={data.quotation ?? null} quotes={received} />;

  switch (step) {
    case 'check_request': {
      const started = (data.sourcing?.requests?.length ?? 0) > 0 || (!!data.sourcing && data.sourcing.stage !== 'new');   // the partners were asked (or the RFQ is past that step)
      const missing = d.readiness?.partnerRequests.missing ?? [];
      const dupe = rfq.possibleDuplicateOf;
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
          <CheckRequest rfq={rfq} imageRead={d.imageRead ?? null} missing={started ? [] : missing} lanes={d.lanes} reviews={d.reviews ?? []} quotationSent={d.quotationSent === true} started={started}
            sourcing={data.sourcing ?? null} confirmations={d.confirmations ?? []} sameAs={data.sameAs ?? []} suggestions={data.suggestions?.items ?? []} />
          <CargoFlags rfqId={rfq.id} canEdit={rfq.canEdit} />
          {parties}
          {sanctions}
          <RfqEdit detail={d} />
          {drafts}
          {lcl}
          {colleague}
          {outcome}
        </div>
      );
    }
    case 'ask_partners':
      // the same line "Looks right" gave on the step before: the pane moved on to the drafts, so it says here what was done and what is next (nothing was sent)
      return (
        <div className="pane-step" data-testid="pane-ask-partners">
          {answer}
          {(data.sourcing?.requests?.length ?? 0) > 0 && <p className="status-line ok" role="status" data-testid="asked-partners"><Icon name="check" size={18} /><T>The partners were asked. Read each request below, then send it.</T></p>}
          {sourcing}{sanctions}{lcl}{colleague}{outcome}
        </div>
      );
    case 'compare':
      return (
        <div className="pane-step" data-testid="review-price-page">
          {answer}
          {checkOwed}
          <Lanes rfqId={rfq.id} canEdit={rfq.canEdit} lanes={d.lanes} reviews={d.reviews ?? []} quotationSent={d.quotationSent === true} transshipment="" />
          {sourcing}
          {review}
          {sanctions}
          {lcl}
          {colleague}
          {outcome}
        </div>
      );
    case 'price_quotation':
      return <div className="pane-step" data-testid="review-price-page">{answer}{checkOwed}{review}{sanctions}{quotation}{lcl}{approvals}{colleague}{outcome}</div>;
    case 'send_quotation':
      return <div className="pane-step" data-testid="pane-send-quotation">{answer}{sanctions}{quotation}{lcl}{approvals}{colleague}{outcome}</div>;
    case 'after_send':
      return <div className="pane-step" data-testid="pane-after-send">{answer}{sanctions}{quotation}{approvals}{outcome}{drafts}{colleague}</div>;
    case 'won_protection':
    case 'won_booking':
    case 'won_handover':
      return <div className="pane-step" data-testid={`pane-${step.replace('_', '-')}`}>{outcome}{booking}{parties}{sanctions}{approvals}{colleague}</div>;
    case 'closed':
      return <div className="pane-step" data-testid="pane-closed">{outcome}{booking}</div>;
  }
}
