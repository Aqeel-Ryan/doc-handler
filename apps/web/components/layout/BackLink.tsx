'use client';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/ui';

/** "Back" returns to where the person came from; with no history (a link opened in a new tab) it goes to the fallback page. */
export function BackLink({ fallback, children = 'Back' }: { fallback: string; children?: React.ReactNode }) {
  const router = useRouter();
  return (
    <button className="button link back-link" type="button" onClick={() => { if (window.history.length > 1) router.back(); else router.push(fallback); }}>
      <Icon name="arrowLeft" size={18} />{children}
    </button>
  );
}
