import Link from 'next/link';
import { T } from '@/components/T';

/** The plain page for anything that is not there, or that the person may not see (the API answers 404 for both, so this page says neither). */
export function NotFound() {
  return (
    <div className="page narrow not-found">
      <div className="empty-page">
        <div className="eyebrow"><T>Not found</T></div>
        <h1><T>We cannot find that page</T></h1>
        <p style={{ margin: 0 }}><T>It may have moved, or it may not be yours to see.</T></p>
        <Link href="/rfqs" className="button primary"><T>Go to RFQs</T></Link>
      </div>
    </div>
  );
}
