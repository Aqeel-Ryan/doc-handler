'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { formatWhen } from '@/lib/rfq';
import { Icon } from '@/components/ui';
import { T, useLang, useTr, useZone } from '@/components/T';

interface Notice { lockedAt: string; lockedUntil: string; failures: number; sources: number }
/** What GET /me/lockout-notice returns: the episode of guessing the person has not been told about, and whether this very sign-in came from a new place. */
interface Body { notice?: Notice | null; newPlace?: boolean }

/**
 * "Someone tried to sign in to your account N times from <n> sources. They did not get in; your own sign-in was not blocked." (nobody is locked out any more) and "You signed in from a new place." Shown once, at the person's next sign-in: GET /me/lockout-notice returns the newest lock they have not been told
 * about and marks it seen as it does, so a later page load shows nothing. It is read from the browser (not the page's server render) so that a prefetch cannot use it up. No email is sent for a lock.
 */
export function LockoutNotice() {
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const [n, setN] = useState<Notice | null>(null);
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    void apiFetch('/me/lockout-notice').then(async (r) => {
      if (!r.ok) return;
      const b = (await r.json().catch(() => null)) as Body | null;
      if (b?.notice) setN(b.notice);
      if (b?.newPlace) setFresh(true);
    }).catch(() => undefined);
  }, []);
  if (!n && !fresh) return null;
  return (
    <div className="notice" role="alert" data-testid="lockout-notice" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
      <Icon name="alert" size={20} />
      <span>
        {n && <>{tr('Someone made {n|attempt} to sign in to your account from {s|source}, around {time}. They did not get in; your own sign-in was not blocked.', { time: formatWhen(n.lockedAt, lang, zone), n: n.failures, s: n.sources })} </>}
        {fresh && <span data-testid="new-place-notice"><T>You signed in from a new place.</T></span>}
      </span>
      <button type="button" className="button small" style={{ marginInlineStart: 'auto' }} onClick={() => { setN(null); setFresh(false); }}><T>Dismiss</T></button>
    </div>
  );
}
