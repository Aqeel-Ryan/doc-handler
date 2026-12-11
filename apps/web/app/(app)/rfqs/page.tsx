import Link from 'next/link';
import { guard } from '@/lib/guard';
import { api, getTr } from '@/lib/api';
import { T } from '@/components/T';
import { PageHead } from '@/components/ui';
import { RfqBoard } from '@/components/features/rfqs/RfqBoard';
import type { RfqItem } from '@/lib/types';

const categories = ['ongoing', 'success', 'rejected', 'passed'] as const;

export default async function RfqsPage({ searchParams }: { searchParams: Promise<{ category?: string; page?: string }> }) {
  await guard('sees');
  const query = await searchParams;
  const category = categories.find((item) => item === query.category) ?? 'ongoing';
  const page = query.page && /^\d{1,6}$/.test(query.page) ? Math.max(1, Number(query.page)) : 1;
  const filter = category === 'passed' ? 'scope=passed' : `category=${category}`;
  const [{ items, hasMore }, tr] = await Promise.all([
    api<{ items: RfqItem[]; hasMore: boolean }>(`/rfqs?tab=all&${filter}&limit=50&page=${page}`),
    getTr(),
  ]);
  const href = (next: number) => `/rfqs?category=${category}&page=${next}`;
  return (
    <div className="page rfqs-page" data-testid="rfqs-page">
      <PageHead title={<T>RFQs</T>} />
      <nav className="row-wrap rfq-categories" aria-label={tr('RFQs')}>
        {categories.map((item) => (
          <Link key={item} href={`/rfqs?category=${item}`} className={`button small${item === category ? ' primary' : ''}`} aria-current={item === category ? 'page' : undefined}>
            {item === 'ongoing' ? <T>Ongoing</T> : item === 'success' ? <T>Won</T> : item === 'rejected' ? <T>Lost</T> : <T>Passed on by me</T>}
          </Link>
        ))}
      </nav>
      <RfqBoard key={`${category}:${page}`} items={items} />
      {(page > 1 || hasMore) && <div className="row-wrap">
        {page > 1 && <Link href={href(page - 1)} className="button small"><T>Previous page</T></Link>}
        {hasMore && <Link href={href(page + 1)} className="button small"><T>Next page</T></Link>}
      </div>}
    </div>
  );
}
