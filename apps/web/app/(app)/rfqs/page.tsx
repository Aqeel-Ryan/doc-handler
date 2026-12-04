import Link from 'next/link';
import { api } from '@/lib/api';
import type { RfqList } from '@/lib/types';
import { Banner, PageHead } from '@/components/ui';
import { RfqFilters, type Scope, type Tab } from '@/components/features/rfqs/RfqFilters';
import { RfqBoard } from '@/components/features/rfqs/RfqBoard';
import { TriageBanner } from '@/components/features/triage/TriageList';
import { T } from '@/components/T';

const SCOPES: Scope[] = ['mine', 'unassigned', 'all'];

/** The RFQs home: board header, Mine / Unassigned / All and To do / All, two amber banners (hidden at zero), the board. */
export default async function RfqsPage({ searchParams }: { searchParams: Promise<{ scope?: string; tab?: string }> }) {
  const q = await searchParams;
  const scope: Scope = SCOPES.includes(q.scope as Scope) ? (q.scope as Scope) : 'mine';
  const tab: Tab = q.tab === 'all' ? 'all' : 'todo';
  const list = await api<RfqList>(`/rfqs?scope=${scope}&tab=${tab}`);
  const { counts, banners, items } = list;
  return (
    <div className="page">
      <PageHead title={<T>RFQs</T>} lead={<T>Requests for a freight quotation, from the mailbox to the customer.</T>} />
      {(banners.unassigned > 0 || banners.needPerson > 0 || (banners.reviewsOpen ?? 0) > 0) && (
        <div className="banners" data-testid="banners">
          {banners.unassigned > 0 && (
            <Banner tone="need" icon="alert" action={<Link href="/rfqs?scope=unassigned&tab=all"><T>Show them</T></Link>}>
              <span><T vars={{ n: banners.unassigned }}>{'{n} unassigned'}</T></span>
            </Banner>
          )}
          {banners.needPerson > 0 && <TriageBanner count={banners.needPerson} />}
          {(banners.reviewsOpen ?? 0) > 0 && (
            <Banner tone="need" icon="alert">
              <span data-testid="reviews-banner"><T vars={{ n: banners.reviewsOpen ?? 0 }}>{'Second-lane reviews open: {n}'}</T></span>
            </Banner>
          )}
        </div>
      )}
      <RfqFilters scope={scope} tab={tab} counts={counts} />
      <RfqBoard key={`${scope}-${tab}`} items={items} />
    </div>
  );
}
