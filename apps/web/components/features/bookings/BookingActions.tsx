'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';

export interface BookingListRow { id: string; reference: string; status: string; client_name: string | null; origin_port: string | null; destination_port: string | null; commodity: string | null; missing: Array<{ field: string; label: string }> }

/** New booking by hand, or a booking started from an Inbox item. Both go to the booking, which then shows what is missing. */
export function BookingActions({ mode, label, itemId }: { mode: 'new' | 'item'; label: string; itemId?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setBusy(true); setErr(null);
    const r = await apiFetch(mode === 'new' ? '/bookings' : `/bookings/from-item/${itemId}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    const b = await r.json();
    router.push(`/bookings/${b.id}`);
  }
  return (<><button className="button primary" data-testid={mode === 'new' ? 'new-booking' : 'start-booking'} disabled={busy} onClick={go}>{label}</button>{err && <p className="form-error" role="alert">{err}</p>}</>);
}
