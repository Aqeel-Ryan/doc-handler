import Link from 'next/link';
import { api, me as getMe } from '@/lib/api';
import { InboxList, type InboxRow, type Person } from '@/components/features/inbox/InboxList';
import { EmptyState } from '@/components/ui';

/** Mail that needs a person: every item has exactly one owner. Mine first, or everyone's; open or closed. */
export default async function InboxPage({ searchParams }: { searchParams: Promise<{ scope?: string; status?: string }> }) {
  const { scope, status } = await searchParams;
  const mine = scope === 'mine';
  const closed = status === 'closed';
  const [me, items, people] = await Promise.all([getMe(), api<InboxRow[]>(`/inbox/items?scope=${mine ? 'mine' : 'all'}&status=${closed ? 'closed' : 'open'}`), api<Person[]>('/team/people')]);
  const link = (s: string | null, st: string | null) => `/inbox?${[s && `scope=${s}`, st && `status=${st}`].filter(Boolean).join('&')}`;
  return (
    <>
      <div className="page-head">
        <h1>Inbox</h1>
        <p>Mail MARSA could not act on by itself. Each item has one owner until someone closes it.</p>
      </div>
      <nav className="tabs" aria-label="Filter">
        <Link href={link(null, closed ? 'closed' : null)} aria-current={!mine ? 'page' : undefined}>Everyone&apos;s</Link>
        <Link href={link('mine', closed ? 'closed' : null)} aria-current={mine ? 'page' : undefined}>Mine</Link>
        <Link href={link(mine ? 'mine' : null, null)} aria-current={!closed ? 'page' : undefined}>Open</Link>
        <Link href={link(mine ? 'mine' : null, 'closed')} aria-current={closed ? 'page' : undefined}>Closed</Link>
        <Link href="/inbox/unmet">Requests MARSA does not cover</Link>
      </nav>
      {items.length === 0 ? <EmptyState title={closed ? 'Nothing closed yet' : 'Nothing is waiting'}>Mail that needs a person appears here.</EmptyState> : <InboxList items={items} people={people} meId={me?.user?.id ?? ''} meRole={me?.user?.role ?? ''} closed={closed} />}
    </>
  );
}
