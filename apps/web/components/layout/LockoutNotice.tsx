'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { formatWhen } from '@/lib/rfq';
import { Icon } from '@/components/ui';
import { T, useLang, useTr, useZone } from '@/components/T';

interface Notice { lockedAt: string; lockedUntil: string; failures: number; sources: number }

/**
 * "Your account was locked on <time> after N wrong attempts from <n> sources." Shown once, at the person's next sign-in: GET /me/lockout-notice returns the newest lock they have not been told
 * about and marks it seen as it does, so a later page load shows nothing. It is read from the browser (not the page's server render) so that a prefetch cannot use it up. No email is sent for a lock.
 */
export function LockoutNotice() {
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const [n, setN] = useState<Notice | null>(null);
  useEffect(() => {
    void apiFetch('/me/lockout-notice').then(async (r) => {
      if (!r.ok) return;
      const b = (await r.json().catch(() => null)) as { notice?: Notice | null } | null;
      if (b?.notice) setN(b.notice);
    }).catch(() => undefined);
  }, []);
  if (!n) return null;
  return (
    <div className="notice" role="alert" data-testid="lockout-notice" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
      <Icon name="alert" size={20} />
      <span>{tr('Your account was locked on {time} after {n|attempt} from {s|source}. If that was not you, tell your Owner.', { time: formatWhen(n.lockedAt, lang, zone), n: n.failures, s: n.sources })}</span>
      <button type="button" className="button small" style={{ marginInlineStart: 'auto' }} onClick={() => setN(null)}><T>Dismiss</T></button>
    </div>
  );
}
