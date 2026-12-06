import Link from 'next/link';
import { api, apiMaybe, me as getMe } from '@/lib/api';
import type { Partner, RfqDetail, Sourcing as SourcingData } from '@/lib/types';
import { Latin, PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { AddressConfirm, CustomerPick, NameConfirm, Readiness } from '@/components/features/rfqs/RfqActions';
import { ImageRead } from '@/components/features/rfqs/ImageRead';
import { Lanes } from '@/components/features/rfqs/Lanes';
import { LooksRight } from '@/components/features/rfqs/LooksRight';
import { Sourcing } from '@/components/features/sourcing/Sourcing';

/**
 * "CHECK THE REQUEST" (decision 23, merge 1). The existing components, composed in the order of the work: who the customer is, the name, the address, what was read from an image, the places and the duplicate hold,
 * and then ONE button, "Looks right, ask the partners". Nothing here re-implements a check: each component calls the same routes as on the RFQ page, and the server refuses what is not ready.
 */
export default async function CheckRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await api<RfqDetail>(`/rfqs/${encodeURIComponent(id)}`);
  const [, sourcing, partnerList] = await Promise.all([getMe(), apiMaybe<SourcingData>(`/rfqs/${encodeURIComponent(id)}/sourcing`), apiMaybe<{ items: Partner[] }>('/partners')]);
  const { rfq, lanes, readiness } = detail;
  const dupe = rfq.possibleDuplicateOf;
  const started = (sourcing?.requests?.length ?? 0) > 0;
  const missing = readiness?.partnerRequests.missing ?? [];
  return (
    <div className="page" data-testid="check-request-page">
      <PageHead title={<T>Check the request</T>} lead={<><Latin className="ref">{rfq.reference}</Latin>{rfq.customer ? <> · <Latin>{rfq.customer.name}</Latin></> : null}</>} />
      {dupe && (
        <div className="notice" data-testid="duplicate-note" role="status">
          <T vars={{ ref: dupe.reference }}>{'Possible duplicate of {ref}: same customer, route and shipment within 14 days. Freight partners are not asked until you decide.'}</T>
        </div>
      )}
      {rfq.heldReason && <div className="notice" data-testid="held-reason" role="status">{rfq.heldReason}</div>}
      {rfq.customerPickNeeded && <CustomerPick rfqId={rfq.id} need={rfq.customerPickNeeded} customer={rfq.customer} />}
      {rfq.customer && rfq.customer.nameConfirmed === false && <NameConfirm rfqId={rfq.id} name={rfq.customer.name} source={rfq.customer.nameSource} canEdit={rfq.canEdit} />}
      {rfq.customerAddress && <AddressConfirm rfqId={rfq.id} view={rfq.customerAddress} canEdit={rfq.canEdit} />}
      {detail.imageRead && <ImageRead rfqId={rfq.id} view={detail.imageRead} canEdit={rfq.canEdit} />}
      {missing.length > 0 && <Readiness rfqId={rfq.id} missing={missing} canEdit={rfq.canEdit} />}
      <Lanes rfqId={rfq.id} canEdit={rfq.canEdit} lanes={lanes} reviews={detail.reviews ?? []} quotationSent={detail.quotationSent === true} transshipment="" />
      <LooksRight rfqId={rfq.id} ready={readiness?.partnerRequests.ok !== false} canEdit={rfq.canEdit} started={started} />
      {started && sourcing && <Sourcing rfqId={rfq.id} canEdit={rfq.canEdit} data={sourcing} missing={[]} partners={partnerList?.items ?? []} />}
      <p className="row-wrap"><Link href={`/rfqs/${rfq.id}/price`} className="task-link" data-testid="to-price"><T>Review the price</T></Link> <Link href={`/rfqs/${rfq.id}`} className="task-link"><T>The whole RFQ</T></Link></p>
    </div>
  );
}
