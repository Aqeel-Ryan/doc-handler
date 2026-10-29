'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { apiFetch } from '@/lib/client';

/** Saves the browser's time zone to the person's profile (once, and again if it changes), so "today" follows them. */
export function ZoneSync({ saved }: { saved: string | null }) {
  const router = useRouter();
  useEffect(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!zone || zone === saved) return;
    apiFetch('/auth/timezone', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ timezone: zone }) })
      .then((r) => { if (r.ok) router.refresh(); }).catch(() => {});
  }, [saved, router]);
  return null;
}
