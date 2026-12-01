import Link from 'next/link';
import { api, t as getT } from '@/lib/api';
import { BookingActions } from '@/components/features/bookings/BookingActions';
import { BookingsBoard, type BoardKpis, type BoardRow, type BookingActivity } from '@/components/features/bookings/BookingsBoard';


/**
 * Bookings: a row per booking from the moment a request arrives until it is delivered, with what needs doing, who has it, and what happened lately.
 * The older address forms still work: ?tab=to_review, ?tab=waiting_client and ?tab=ready open the board already filtered.
 */
export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ tab?: string; stage?: string; status?: string }> }) {
  const sp = await searchParams;
  const [d, board] = await Promise.all([getT(), api<{ rows: BoardRow[]; activity: BookingActivity[]; kpis: BoardKpis }>('/bookings/board')]);
  const stages: string[] = sp.tab === 'ready' ? ['checked'] : (sp.stage ?? '').split(',').filter(Boolean) as string[];
  const statuses: string[] = sp.tab === 'to_review' ? ['to_check'] : sp.tab === 'waiting_client' ? ['waiting'] : (sp.status ?? '').split(',').filter(Boolean) as string[];
  const tab = sp.tab === 'all' ? 'all' : 'todo';
  return (
    <BookingsBoard rows={board.rows} activity={board.activity} kpis={board.kpis} initial={{ tab, stages, statuses }}
      actions={<><BookingActions mode="new" label={d.bk_new} /><Link className="button" data-testid="clients-link" href="/clients">{d.cl_title}</Link></>} />
  );
}
