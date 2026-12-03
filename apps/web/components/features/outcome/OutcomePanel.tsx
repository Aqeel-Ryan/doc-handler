import { apiMaybe } from '@/lib/api';
import type { OutcomeData } from '@/lib/outcome';
import { Outcome } from './Outcome';

/** Step 4 of the RFQ page: how it ended (or that it has not), read from the API. */
export async function OutcomePanel({ rfqId }: { rfqId: string }) {
  const data = await apiMaybe<OutcomeData>(`/rfqs/${encodeURIComponent(rfqId)}/outcome`);
  if (!data) return null;
  return <Outcome rfqId={rfqId} data={data} />;
}
