import Link from 'next/link';
import { api, apiMaybe, me as getMe } from '@/lib/api';
import { worksRfqs } from '@/lib/roles';
import type { Partner, RfqDetail, Sourcing as SourcingData } from '@/lib/types';
import { Latin, PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { Sourcing } from '@/components/features/sourcing/Sourcing';
import { ComparePanel } from '@/components/features/compare/ComparePanel';
import { SanctionsReview } from '@/components/features/sanctions/SanctionsReview';
import { QuotationPanel } from '@/components/features/quotation/QuotationPanel';
import { ApprovalPanel } from '@/components/features/approvals/ApprovalPanel';
import { AddressConfirm, NameConfirm } from '@/components/features/rfqs/RfqActions';

/**
 * "REVIEW THE PRICE" (decision 23, merge 3). The partners' replies (and the figures read from an image, to confirm), the comparison with the choice of an option (its coverage question and the not-priced list), the
 * sanctions check, the markup and terms and "Make the draft", and the manager's approval. The existing components, composed; every check is the server's: a quotation is refused until the name is confirmed, the
 * send is refused until the address is confirmed, a match is cleared, an approval is given. The name and address are shown here too, because the quotation cannot go without them.
 */
export default async function ReviewPricePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await api<RfqDetail>(`/rfqs/${encodeURIComponent(id)}`);
  const [me, sourcing, partnerList] = await Promise.all([getMe(), apiMaybe<SourcingData>(`/rfqs/${encodeURIComponent(id)}/sourcing`), apiMaybe<{ items: Partner[] }>('/partners')]);
  const { rfq, readiness, timeline } = detail;
  return (
    <div className="page" data-testid="review-price-page">
      <PageHead title={<T>Review the price</T>} lead={<><Latin className="ref">{rfq.reference}</Latin>{rfq.customer ? <> · <Latin>{rfq.customer.name}</Latin></> : null}</>} />
      {rfq.customer && rfq.customer.nameConfirmed === false && <NameConfirm rfqId={rfq.id} name={rfq.customer.name} source={rfq.customer.nameSource} canEdit={rfq.canEdit} />}
      {rfq.customerAddress && <AddressConfirm rfqId={rfq.id} view={rfq.customerAddress} canEdit={rfq.canEdit} />}
      {sourcing && <Sourcing rfqId={rfq.id} canEdit={rfq.canEdit} data={sourcing} missing={readiness?.partnerRequests.ok === false ? readiness.partnerRequests.missing : []} partners={partnerList?.items ?? []} />}
      {sourcing && <ComparePanel rfqId={rfq.id} canEdit={rfq.canEdit} stage={sourcing.stage} />}
      <SanctionsReview key={`${(detail.parties ?? []).map((p) => `${p.role}:${p.name}:${p.country ?? ''}`).join('|')}#${timeline.length}`} rfqId={rfq.id} canDecide={worksRfqs(me.user) && me.user.sanctionsReviewer} />
      <QuotationPanel rfqId={rfq.id} canEdit={rfq.canEdit} />
      <ApprovalPanel rfqId={rfq.id} canEdit={rfq.canEdit} />
      <p className="row-wrap"><Link href={`/rfqs/${rfq.id}/check`} className="task-link"><T>Check the request</T></Link> <Link href={`/rfqs/${rfq.id}`} className="task-link"><T>The whole RFQ</T></Link></p>
    </div>
  );
}
