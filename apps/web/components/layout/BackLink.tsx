import Link from 'next/link';
import { Icon } from '@/components/ui';

/**
 * Top-left "Back". It always goes up to this page's parent (or to where a review started) and names it;
 * it never follows browser history, so tabs, saves and the end of a review cannot make it land somewhere odd.
 */
export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link className="back-link" href={href}><Icon name="arrowLeft" size={18} />{children}</Link>;
}
