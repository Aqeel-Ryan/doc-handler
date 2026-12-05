import { apiMaybe } from '@/lib/api';
import type { ApprovalState } from '@/lib/approval';
import { ApprovalCard } from './ApprovalCard';

/** The RFQ page's approval card: reads the state from the API (the coordinator and their manager may read it; nobody else reaches the page). */
export async function ApprovalPanel({ rfqId, canEdit }: { rfqId: string; canEdit: boolean }) {
  const state = await apiMaybe<ApprovalState>(`/rfqs/${encodeURIComponent(rfqId)}/approvals`);
  if (!state) return null;
  return <ApprovalCard rfqId={rfqId} state={state} canEdit={canEdit} />;
}
