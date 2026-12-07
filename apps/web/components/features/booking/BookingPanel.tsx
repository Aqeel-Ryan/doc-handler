import { apiMaybe } from '@/lib/api';
import type { BookingData } from '@/lib/booking';
import { BookingCard } from './BookingCard';

/** The Booking card of a WON RFQ, read from the API. Nothing for an RFQ that was not won, or that has no partner to book with. */
export async function BookingPanel({ rfqId }: { rfqId: string }) {
  const data = await apiMaybe<BookingData>(`/rfqs/${encodeURIComponent(rfqId)}/booking`);
  if (!data || data.rfqStatus !== 'won' || data.legs.length === 0) return null;
  return <BookingCard rfqId={rfqId} data={data} />;
}
