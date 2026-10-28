import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { backLabel, safeFrom } from '@/lib/words';
import { parseWalk, scopeQuery, itemHref } from '@/lib/walk';
import type { ReviewItemData } from '@/lib/types';
import { ButtonLink, Card, IconDisc } from '@/components/ui';

/** End of a walk: how many items were reviewed and how many were skipped, and a way back. */
export default async function ReviewDone({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const w = parseWalk(sp, (s) => safeFrom(s));
  const open = w.scope === 'doc' ? [] : await api<ReviewItemData[]>(`/review-items${scopeQuery(w)}`);
  // An item that appeared since the walk began (and was not visited) is offered, not hidden.
  const next = open.find((i) => !w.seen.includes(i.document_id));
  if (next) redirect(itemHref(next.document_id, w));
  const skipped = w.skip.length;
  const reviewed = Math.max(0, w.seen.length - skipped);
  return (
    <>
      <div className="page-head"><h1>Review finished</h1></div>
      <Card className="card-pad" style={{ maxInlineSize: 640 }}>
        <div className="task" style={{ gridTemplateColumns: 'auto minmax(0, 1fr)', padding: 0 }}>
          <IconDisc tone="ok" icon="check" />
          <div>
            <b style={{ fontSize: 19 }}>{reviewed} {reviewed === 1 ? 'item' : 'items'} reviewed{skipped ? `, ${skipped} skipped` : ''}</b>
            {skipped > 0 && <p className="secondary" style={{ margin: '6px 0 0' }}>Skipped items stay in Review until they are done.</p>}
          </div>
        </div>
        <div className="actions" style={{ marginBlockStart: 20 }}>
          <ButtonLink variant="primary" href={w.from}>{backLabel(w.from)}</ButtonLink>
          {skipped > 0 && w.skip[0] && <ButtonLink href={itemHref(w.skip[0], { ...w, seen: [], skip: [] })}>Review the skipped</ButtonLink>}
        </div>
      </Card>
    </>
  );
}
