'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon } from '@/components/ui';
import { useTr } from '@/components/T';

/** The assistant, always one click away: a round button at the bottom right of every screen (it hides on its own page). */
export function AqeelButton() {
  const tr = useTr();
  const path = usePathname();
  if (path.startsWith('/alex')) return null;
  return <Link href="/alex" className="aqeel-fab" aria-label={tr('Ask Aqeel')} title={tr('Ask Aqeel')}><Icon name="sparkles" size={26} /></Link>;
}
