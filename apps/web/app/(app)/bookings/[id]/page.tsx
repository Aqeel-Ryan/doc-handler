import { notFound } from 'next/navigation';
import { api, me as getMe, t as getT } from '@/lib/api';
import { BookingView, type BookingDetail } from '@/components/features/bookings/BookingView';

export default async function BookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [d, me] = await Promise.all([getT(), getMe()]);
  let data: BookingDetail;
  try { data = await api<BookingDetail>(`/bookings/${id}`); } catch (e) { if ((e as { status?: number }).status === 404) notFound(); throw e; }
  const labels = Object.fromEntries(Object.entries(d).filter(([k]) => k.startsWith('bk_'))) as Record<string, string>;
  return <BookingView data={data} t={labels} canPush={!!me?.permissions.includes('booking.push')} />;
}
