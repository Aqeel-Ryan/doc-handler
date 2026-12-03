'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { Icon } from '@/components/ui';
import { useTr } from '@/components/T';

/** Tells every bell on the page that the alerts changed (the Alerts page marked some as read), so the count is read again at once. */
export const ALERTS_CHANGED = 'spot:alerts-changed';
const EVERY_MS = 60_000;

/**
 * The bell in the top of the rail: the number of unread alerts (a cheap GET /alerts/count) read again every 60 seconds and when the window is focused or shown again. It is a link to the
 * Alerts page. The number is words as well as a figure for a screen reader.
 */
export function AlertBell({ initial }: { initial: number }) {
  const tr = useTr();
  const [n, setN] = useState(initial);
  const refresh = useCallback(async () => {
    const r = await apiFetch('/alerts/count').catch(() => null);
    if (!r || !r.ok) return;
    const b = (await r.json().catch(() => null)) as { unread?: number } | null;
    if (typeof b?.unread === 'number') setN(b.unread);
  }, []);
  useEffect(() => {
    const timer = setInterval(() => void refresh(), EVERY_MS);
    const onFocus = () => void refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(ALERTS_CHANGED, onFocus);
    return () => { clearInterval(timer); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener(ALERTS_CHANGED, onFocus); };
  }, [refresh]);
  return (
    <Link href="/alerts" className="bell-link" data-testid="alert-bell" data-unread={n} aria-label={n > 0 ? tr('Alerts, {n} unread', { n }) : tr('Alerts')}>
      <Icon name="bell" size={22} />
      {n > 0 && <span className="badge" data-testid="alert-count" aria-hidden>{n > 99 ? '99+' : n}</span>}
    </Link>
  );
}
