import Link from 'next/link';
import { api, apiMaybe } from '@/lib/api';
import type { Partner, RfqDetail, Sourcing as SourcingData } from '@/lib/types';
import type { RfqSuggestions } from '@/lib/learning';
import { Latin, PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { CheckRequest } from '@/components/features/rfqs/CheckRequest';
import { CargoFlags } from '@/components/features/rfqs/CargoFlags';
import { Sourcing } from '@/components/features/sourcing/Sourcing';

/**
 * "CHECK THE REQUEST" (decision 23, merge 1). One screen: the customer, the name and the address in one confirmation, what was read from an image, the places, the duplicate decision, and ONE button, "Looks right, ask the partners",
 * which posts every answer on the screen to /rfqs/:id/check-request. The Send of each partner request stays below, a step of its own.
 */
export default async function CheckRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await api<RfqDetail>(`/rfqs/${encodeURIComponent(id)}`);
  const [sourcing, partnerList, sameAs] = await Promise.all([apiMaybe<SourcingData>(`/rfqs/${encodeURIComponent(id)}/sourcing`), apiMaybe<{ items: Partner[] }>('/partners'), apiMaybe<{ sources: Array<{ id: string; reference: string; origin: string | null; destination: string | null; mode: string | null }> }>(`/rfqs/${encodeURIComponent(id)}/repeat-sources`)]);
  const { rfq, lanes, readiness } = detail;
  const dupe = rfq.possibleDuplicateOf;
  const started = (sourcing?.requests?.length ?? 0) > 0 || (!!sourcing && sourcing.stage !== 'new');   // the partners were asked (or the RFQ is past that step)
  const missing = readiness?.partnerRequests.missing ?? [];
  // what the server fills in from earlier reviews (decision 46); this request only reads: the screen reports what it drew (RecommendedList)
  const suggested = started || !rfq.canEdit ? null : await apiMaybe<RfqSuggestions>(`/rfqs/${encodeURIComponent(id)}/suggestions`);
  return (
    <div className="page" data-testid="check-request-page">
      <PageHead title={<T>Check the request</T>} lead={<><Latin className="ref">{rfq.reference}</Latin>{rfq.customer ? <> · <Latin>{rfq.customer.name}</Latin></> : null}</>} />
      {dupe && (
        <div className="notice" data-testid="duplicate-note" role="status">
          <T vars={{ ref: dupe.reference }}>{'Possible duplicate of {ref}: same customer, route and shipment within 14 days. Freight partners are not asked until you decide.'}</T>{' '}
          {dupe.assigneeName
            ? <span data-testid="duplicate-assignee"><T vars={{ name: dupe.assigneeName }}>{'It is with {name}.'}</T></span>
            : <span data-testid="duplicate-assignee"><T>Nobody has it yet.</T></span>}
        </div>
      )}
      <CheckRequest rfq={rfq} imageRead={detail.imageRead ?? null} missing={started ? [] : missing} lanes={lanes} reviews={detail.reviews ?? []} quotationSent={detail.quotationSent === true} started={started} sourcing={sourcing} confirmations={detail.confirmations ?? []} sameAs={sameAs?.sources ?? []} suggestions={suggested?.items ?? []} />
      <CargoFlags rfqId={rfq.id} canEdit={rfq.canEdit} />
      {started && sourcing && <Sourcing rfqId={rfq.id} canEdit={rfq.canEdit} data={sourcing} missing={[]} partners={partnerList?.items ?? []} />}
      <p className="row-wrap"><Link href={`/rfqs/${rfq.id}/price`} className="task-link" data-testid="to-price"><T>Review the price</T></Link> <Link href={`/rfqs/${rfq.id}`} className="task-link" data-testid="to-rfq"><T>The whole RFQ</T></Link></p>
    </div>
  );
}
