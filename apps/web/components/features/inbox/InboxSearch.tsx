'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui';
import { useTr } from '@/components/T';

/** The search box: the list follows what is typed (after a short pause), a cross clears it. Search always covers every mailbox. */
export function InboxSearch({ tab, initial, keep }: { tab: string; initial: string; keep: Record<string, string> }) {
  const tr = useTr();
  const router = useRouter();
  const [v, setV] = useState(initial);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => {
      const p = new URLSearchParams({ tab, ...keep });
      if (v.trim()) p.set('q', v.trim());
      router.replace(`/inbox?${p}`);
    }, 350);
    return () => clearTimeout(t);
  }, [v]);
  return (
    <div className="mv-search" role="search">
      <input name="q" type="text" value={v} onChange={(e) => setV(e.target.value)} placeholder={tr('Search sender, subject or file')} aria-label={tr('Search sender, subject or file')} autoComplete="off" />
      {v && <button type="button" className="mv-clear" aria-label={tr('Clear search')} onClick={() => setV('')}><Icon name="x" size={16} /></button>}
    </div>
  );
}
