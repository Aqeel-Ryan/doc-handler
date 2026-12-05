'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card } from '@/components/ui';
import { T } from '@/components/T';
import { Hit } from './SanctionsReview';
import type { SanctionsHit } from './sanctions';

export interface OpenMatch extends SanctionsHit { subjectKind: string; subjectId: string; reference: string | null; subjectName: string | null }

/** Every open possible match of every subject (RFQs, customers, freight partners) for the reviewers the Owner named, each with the two decisions. A reviewer sees the match, not the RFQ of a colleague: the reference is text, not a link. */
export function OpenMatches({ items }: { items: OpenMatch[] }) {
  const router = useRouter();
  return (
    <Card as="section" className="section-card" aria-labelledby="om-h" data-testid="open-matches">
      <h2 id="om-h"><T>Open sanctions matches</T></h2>
      {items.length === 0 ? <p className="muted" style={{ margin: 0 }} data-testid="open-matches-none"><T>No possible match is waiting for review.</T></p> : (
        <div className="stack">
          {items.map((h) => (
            <div key={h.id} className="stack" data-testid="open-match" data-kind={h.subjectKind}>
              <p className="muted small" style={{ margin: 0 }}>
                {h.rfqId ? <span data-testid="open-match-link">{h.reference ?? <T>The RFQ</T>}</span>
                  : h.subjectKind === 'partner' ? <Link href="/partners" className="task-link" data-testid="open-match-link"><T>Freight partner</T>{h.subjectName ? `: ${h.subjectName}` : ''}</Link>
                    : <Link href={`/customers/${h.subjectId}`} className="task-link" data-testid="open-match-link"><T>Customer</T>{h.subjectName ? `: ${h.subjectName}` : ''}</Link>}
              </p>
              <Hit hit={h} canDecide onDone={async () => { router.refresh(); }} />
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
