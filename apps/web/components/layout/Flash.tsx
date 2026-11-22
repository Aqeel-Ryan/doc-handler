'use client';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

/** The short confirmation after an action (?msg=…). Announced politely, gone after a few seconds. */
function FlashInner() {
  const tr = useTr();
  const params = useSearchParams();
  const path = usePathname();
  const incoming = params.get('msg');
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!incoming) return;
    setText(incoming.slice(0, 200));
    // Take ?msg out of the address so a reload does not show it again.
    const u = new URL(window.location.href);
    u.searchParams.delete('msg');
    window.history.replaceState(window.history.state, '', `${u.pathname}${u.search}${u.hash}`);
    const t = setTimeout(() => setText(null), 4000);
    return () => clearTimeout(t);
  }, [incoming, path]);
  return (
    <div className="flash-region" role="status" aria-live="polite">
      {text && <p className="flash"><Icon name="check" size={18} />{text}<button className="button link" onClick={() => setText(null)} aria-label={tr('Dismiss')}><T>Dismiss</T></button></p>}
    </div>
  );
}
export function Flash() { return <Suspense fallback={null}><FlashInner /></Suspense>; }
