import { guard } from '@/lib/guard';
import { api } from '@/lib/api';
import type { RfqList } from '@/lib/types';
import { Card, EmptyState, Icon, PageHead } from '@/components/ui';
import { T } from '@/components/T';
import { RfqBoard } from '@/components/features/rfqs/RfqBoard';

/**
 * A MANAGER's page (a manager has no inbox: the inbox and its step pane are for those who work RFQs). Exactly what the role allows (DECISIONS, roles): the approvals waiting for this manager first, then the RFQs
 * of their coordinators, read only (never unassigned ones). Each opens the RFQ's read-only page, where the manager approves or declines (the markup, the credit terms, skipping the protection document).
 */
export default async function ApprovalsPage() {
  await guard((u) => u.role === 'manager');
  const list = await api<RfqList>('/rfqs?tab=all');
  const waiting = list.items.filter((i) => i.waitingForMyApproval);
  return (
    <div className="page" data-testid="manager-page">
      <PageHead title={<T>Approvals</T>} lead={<T>The approvals waiting for you, and the RFQs of your coordinators. You read these. You cannot change them.</T>} />
      {list.managersOff ? (
        <div className="note-box" data-testid="managers-off" role="status"><Icon name="info" /><span><T>Managers are switched off.</T></span></div>
      ) : (
        <>
          <section aria-labelledby="wait-h" className="stack" data-testid="approvals-waiting">
            <h2 id="wait-h"><T>Waiting for your approval</T></h2>
            {waiting.length === 0
              ? <Card><EmptyState title={<T>Nothing is waiting for your approval.</T>} icon="check" /></Card>
              : <RfqBoard key="waiting" items={waiting} />}
          </section>
          <section aria-labelledby="managed-h" className="stack" data-testid="approvals-managed">
            <h2 id="managed-h"><T>RFQs of your coordinators</T></h2>
            <RfqBoard key="managed" items={list.items} />
          </section>
        </>
      )}
    </div>
  );
}
