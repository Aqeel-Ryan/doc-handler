'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Re-fetches the server component: quickly while documents are being read, slowly otherwise so mail and reviews show up on their own. Paused while the tab is hidden. */
export function AutoRefresh({ active, everyMs = 5000 }: { active: boolean; everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { if (document.visibilityState !== 'hidden') router.refresh(); }, everyMs);
    return () => clearInterval(t);
  }, [active, everyMs, router]);
  return null;
}
