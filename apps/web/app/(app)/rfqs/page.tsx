import Link from 'next/link';
import { api, getTr } from '@/lib/api';
import type { RfqList } from '@/lib/types';
import { Banner, EmptyState, Latin, PageHead, StatusPill } from '@/components/ui';
import { RfqFilters, type Scope, type Tab } from '@/components/features/rfqs/RfqFilters';
import { T, TD } from '@/components/T';

const SCOPES: Scope[] = ['mine', 'unassigned', 'all'];

/** The RFQs home: board header, Mine / Unassigned / All and To do / All, two amber banners (hidden at zero), the list. */
export default async function RfqsPage({ searchParams }: { searchParams: Promise<{ scope?: string; tab?: string }> }) {
  const q = await searchParams;
  const scope: Scope = SCOPES.includes(q.scope as Scope) ? (q.scope as Scope) : 'mine';
  const tab: Tab = q.tab === 'all' ? 'all' : 'todo';
  const tr = await getTr();
  const list = await api<RfqList>(`/rfqs?scope=${scope}&tab=${tab}`);
  const { counts, banners, items } = list;
  return (
    <div className="page">
      <PageHead title={<T>RFQs</T>} lead={<T>Requests for a freight quotation, from the mailbox to the customer.</T>} />
      {(banners.unassigned > 0 || banners.needPerson > 0) && (
        <div className="banners" data-testid="banners">
          {banners.unassigned > 0 && (
            <Banner tone="need" icon="alert" action={<Link href="/rfqs?scope=unassigned&tab=all"><T>Show them</T></Link>}>
              <span><T vars={{ n: banners.unassigned }}>{'{n} unassigned'}</T></span>
            </Banner>
          )}
          {banners.needPerson > 0 && (
            <Banner tone="need" icon="mail">
              <span>{banners.needPerson === 1 ? <T>1 mail needs a person</T> : <T vars={{ n: banners.needPerson }}>{'{n} mails need a person'}</T>}</span>
            </Banner>
          )}
        </div>
      )}
      <RfqFilters scope={scope} tab={tab} counts={counts} />
      {items.length === 0 ? (
        <div className="card"><EmptyState title={<T>No RFQs yet.</T>} icon="inbox"><p style={{ margin: 0, maxInlineSize: '60ch' }}><T>A request in the common mailbox, a coordinator's mailbox or the New RFQ form becomes one here.</T></p></EmptyState></div>
      ) : (
        <div className="data-table">
          <div className="table-wrap">
            <table className="stack-table">
              <thead><tr><th><T>Reference</T></th><th><T>Customer</T></th><th><T>Lane</T></th><th><T>Status</T></th><th><T>Assigned to</T></th></tr></thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id}>
                    <td className="ref"><Link href={`/rfqs/${r.id}`} className="row-link"><Latin>{r.reference ?? r.id}</Latin></Link></td>
                    <td data-label={tr('Customer')}><Latin>{r.customer ?? ''}</Latin></td>
                    <td data-label={tr('Lane')}><Latin>{r.lane ?? ''}</Latin></td>
                    <td data-label={tr('Status')}>{r.status ? <StatusPill tone={r.statusTone ?? 'neutral'}><TD>{r.status}</TD></StatusPill> : null}</td>
                    <td data-label={tr('Assigned to')}><Latin>{r.assignee ?? ''}</Latin></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
