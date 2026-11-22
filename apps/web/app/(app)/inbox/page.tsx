import Link from 'next/link';
import { api, me as getMe, t as getT, getTr } from '@/lib/api';
import { InboxList, type InboxRow, type Person } from '@/components/features/inbox/InboxList';
import { EmptyState, SearchInput } from '@/components/ui';

/** Mail that needs a person: every item has exactly one owner. Mine first, or everyone's; open or closed; searchable by sender or subject. */
export default async function InboxPage({ searchParams }: { searchParams: Promise<{ scope?: string; status?: string; q?: string }> }) {
  const tr = await getTr();
  const { scope, status, q } = await searchParams;
  const mine = scope === 'mine';
  const closed = status === 'closed';
  const [me, d, items, people] = await Promise.all([getMe(), getT(), api<InboxRow[]>(`/inbox/items?scope=${mine ? 'mine' : 'all'}&status=${closed ? 'closed' : 'open'}${q ? `&q=${encodeURIComponent(q)}` : ''}`), api<Person[]>('/team/people')]);
  const labels = Object.fromEntries(Object.entries(d).filter(([k]) => /^(ib|ic|cr|uc|bk_from_item)/.test(k))) as Record<string, string>;
  const link = (s: string | null, st: string | null) => `/inbox?${[s && `scope=${s}`, st && `status=${st}`, q && `q=${encodeURIComponent(q)}`].filter(Boolean).join('&')}`;
  return (
    <>
      <div className="page-head">
        <h1>{d.ib_title}</h1>
        <p>{d.ib_intro}</p>
      </div>
      <nav className="actions" aria-label={tr('Filter')} style={{ marginBlockEnd: 12 }}>
        <Link aria-current={!mine ? "true" : undefined} className={`button ${!mine ? 'primary' : ''}`} href={link(null, closed ? 'closed' : null)}>{d.ib_everyones}</Link>
        <Link aria-current={mine ? "true" : undefined} className={`button ${mine ? 'primary' : ''}`} href={link('mine', closed ? 'closed' : null)}>{d.ib_mine}</Link>
        <Link aria-current={!closed ? "true" : undefined} className={`button ${!closed ? 'primary' : ''}`} href={link(mine ? 'mine' : null, null)}>{d.ib_open}</Link>
        <Link aria-current={closed ? "true" : undefined} className={`button ${closed ? 'primary' : ''}`} href={link(mine ? 'mine' : null, tr('closed'))}>{d.ib_closed}</Link>
        <Link className="button" href="/inbox/unmet">{d.ib_unmet_link}</Link>
      </nav>
      <div style={{ marginBlockEnd: 16 }}><SearchInput action="/inbox" defaultValue={q ?? ''} placeholder={d.ib_search} hidden={{ ...(mine ? { scope: 'mine' } : {}), ...(closed ? { status: 'closed' } : {}) }} /></div>
      {items.length === 0 ? <EmptyState title={closed ? d.ib_nothing_closed : d.ib_nothing_waiting}>{d.ib_waits_here}</EmptyState> : <InboxList items={items} people={people} meId={me?.user?.id ?? ''} meRole={me?.user?.role ?? ''} closed={closed} t={labels} />}
    </>
  );
}
