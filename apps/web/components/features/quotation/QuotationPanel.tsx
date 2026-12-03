import { apiMaybe } from '@/lib/api';
import type { QuotationData } from '@/lib/quotation';
import { Quotation } from './Quotation';

/** Step 3 of the RFQ page: reads the quotation, the chosen option and the suggested margin from the API and shows them. Shown from the moment an option is chosen until the RFQ is closed. */
export async function QuotationPanel({ rfqId, canEdit }: { rfqId: string; canEdit: boolean }) {
  const data = await apiMaybe<QuotationData>(`/rfqs/${encodeURIComponent(rfqId)}/quotation`);
  if (!data || (!data.chosen && !data.quotation)) return null;
  return <Quotation rfqId={rfqId} canEdit={canEdit} data={data} />;
}
