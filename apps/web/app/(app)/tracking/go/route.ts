import { NextResponse, type NextRequest } from 'next/server';
import { TRACK_KINDS, trackDestination, type TrackKind } from '@/lib/track-link';

/**
 * Any tracking request in MARSA can point here: `/tracking/go?number=MSKU1234565` (optionally `&kind=container|aircargo`). It sends the person on to the shipping line's own tracking page when the number says which line it is, else to the result page of
 * TrackandTrace.com. Only the number and the kind leave MARSA, never a shipment, a customer or a reference. A number that
 * is not plausible goes back to the Tracking page with a note instead of out to the internet.
 */
export function GET(req: NextRequest) {
  const kindRaw = req.nextUrl.searchParams.get('kind') ?? 'auto';
  const kind = (TRACK_KINDS as readonly string[]).includes(kindRaw) ? (kindRaw as TrackKind) : 'auto';
  const to = trackDestination(req.nextUrl.searchParams.get('number'), kind);
  if (!to) return NextResponse.redirect(new URL('/tracking?bad=1', req.nextUrl.origin), 303);
  return NextResponse.redirect(to.url, 302);
}
