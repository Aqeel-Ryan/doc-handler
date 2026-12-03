import { apiMaybe } from '@/lib/api';
import type { Comparison, MarginPreview } from '@/lib/compare';
import { Compare } from './Compare';

/** Step 2 of the RFQ page: reads the stored comparison and the margin suggestion from the API (nothing is worked out here) and shows them. Shown from "Partner prices" until the RFQ is quoted. */
export async function ComparePanel({ rfqId, canEdit, stage }: { rfqId: string; canEdit: boolean; stage: string }) {
  if (!['sourcing', 'compare', 'quote'].includes(stage)) return null;
  const id = encodeURIComponent(rfqId);
  const [comparison, margin] = await Promise.all([apiMaybe<Comparison>(`/rfqs/${id}/compare`), apiMaybe<MarginPreview>(`/rfqs/${id}/margin`)]);
  if (!comparison) return null;
  return <Compare rfqId={rfqId} canEdit={canEdit} comparison={comparison} margin={margin} />;
}
