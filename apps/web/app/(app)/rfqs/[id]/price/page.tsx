import Link from 'next/link';
import { api, apiMaybe, me as getMe } from '@/lib/api';
import { worksRfqs } from '@/lib/roles';
import type { Comparison, MarginPreview } from '@/lib/compare';
import type { QuotationData } from '@/lib/quotation';
import type { Partner, RfqDetail, Sourcing as SourcingData } from '@/lib/types';
import { Latin, PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { Sourcing } from '@/components/features/sourcing/Sourcing';
import { Lanes } from '@/components/features/rfqs/Lanes';
import { ReviewPrice } from '@/components/features/compare/ReviewPrice';
import { SanctionsReview } from '@/components/features/sanctions/SanctionsReview';
import { Quotation } from '@/components/features/quotation/Quotation';
import { ApprovalPanel } from '@/components/features/approvals/ApprovalPanel';
import { LclDigestAsk } from '@/components/features/choices/LclDigestAsk';

/**
 * "REVIEW THE PRICE" (decision 23, merges 2 and 3). ONE screen: the partners' replies, the comparison (opened by the screen itself), the option to choose with everything to answer about it, the markup and the terms, and ONE button
 * that makes the quotation draft (POST /rfqs/:id/review-price). Then the draft, the PDF and its Send. Not merged: the sanctions review and the manager's approval (asked for after the draft), the Send of a partner request and of the quotation.
 */
export default async function ReviewPricePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rid = encodeURIComponent(id);
  const detail = await api<RfqDetail>(`/rfqs/${rid}`);
  const [me, sourcing, partnerList, comparison, margin, quotation] = await Promise.all([
    getMe(), apiMaybe<SourcingData>(`/rfqs/${rid}/sourcing`), apiMaybe<{ items: Partner[] }>('/partners'),
    apiMaybe<Comparison>(`/rfqs/${rid}/compare`), apiMaybe<MarginPreview>(`/rfqs/${rid}/margin`), apiMaybe<QuotationData>(`/rfqs/${rid}/quotation`),
  ]);
  const { rfq, readiness, timeline } = detail;
  const received = (sourcing?.quotes ?? []).filter((q) => q.status === 'received');
  const owed = (readiness?.quotation.missing ?? []).filter((m) => m.field === 'customer_name');
  const addressOpen = !!rfq.customerAddress && !!rfq.customerAddress.address && !rfq.customerAddress.confirmed;
  return (
    <div className="page" data-testid="review-price-page">
      <PageHead title={<T>Review the price</T>} lead={<><Latin className="ref">{rfq.reference}</Latin>{rfq.customer ? <> · <Latin>{rfq.customer.name}</Latin></> : null}</>} />
      {(owed.length > 0 || addressOpen) && (
        <div className="notice" data-testid="check-owed" role="status">
          {owed.length > 0 && <p style={{ margin: 0 }}><T>The customer name is not confirmed yet. A quotation cannot be drafted until it is.</T></p>}
          {addressOpen && <p style={{ margin: 0 }}><T>The customer address is not confirmed yet. The quotation cannot be sent to it until it is.</T></p>}
          <p style={{ margin: '4px 0 0' }}><Link href={`/rfqs/${rfq.id}/check`} className="task-link" data-testid="to-check-owed"><T>Confirm it on Check the request</T></Link></p>
        </div>
      )}
      <Lanes rfqId={rfq.id} canEdit={rfq.canEdit} lanes={detail.lanes} reviews={detail.reviews ?? []} quotationSent={detail.quotationSent === true} transshipment="" />
      {sourcing && <Sourcing rfqId={rfq.id} canEdit={rfq.canEdit} data={sourcing} missing={[]} partners={partnerList?.items ?? []} />}
      <ReviewPrice rfqId={rfq.id} canEdit={rfq.canEdit} comparison={comparison} margin={margin} quotation={quotation} quotes={received} />
      <SanctionsReview key={`${(detail.parties ?? []).map((p) => `${p.role}:${p.name}:${p.country ?? ''}`).join('|')}#${timeline.length}`} rfqId={rfq.id} canDecide={worksRfqs(me.user) && me.user.sanctionsReviewer} />
      {quotation?.quotation && <Quotation rfqId={rfq.id} canEdit={rfq.canEdit} data={quotation} />}
      {/* the server lists the question as pending only once this person has made a quotation on an LCL lane (decision 50): until then it shows nothing */}
      {rfq.canEdit && detail.lanes.some((l) => l.mode === 'LCL') && <LclDigestAsk />}
      <ApprovalPanel rfqId={rfq.id} canEdit={rfq.canEdit} />
      <p className="row-wrap"><Link href={`/rfqs/${rfq.id}/check`} className="task-link" data-testid="to-check"><T>Check the request</T></Link> <Link href={`/rfqs/${rfq.id}`} className="task-link" data-testid="to-rfq"><T>The whole RFQ</T></Link></p>
    </div>
  );
}
