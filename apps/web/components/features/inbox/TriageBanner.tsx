import Link from 'next/link';
import { Icon } from '@/components/ui';
import { T } from '@/components/T';

/**
 * The amber line on the board: mail that FAILED to be read (a "Possible RFQ" with the reason processing_failed; the API counts only those). Mail that merely looks like an RFQ is not announced
 * here (quiet by default: it is a small mark in the inbox list). The link opens the inbox with the "Possible RFQs" filter on.
 */
export function TriageBanner({ count }: { count: number }) {
  return (
    <div className="banner-block" data-testid="triage-banner">
      <div className="banner-row need" role="status">
        <Icon name="mail" />
        <span>{count === 1 ? <T>1 mail could not be read</T> : <T vars={{ n: count }}>{'{n|mail} could not be read'}</T>}</span>
        <Link className="button grow" href="/inbox?filter=possible" data-testid="triage-banner-link"><T>Open them in the inbox</T></Link>
      </div>
    </div>
  );
}
