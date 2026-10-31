import { redirect } from 'next/navigation';
import { api } from '@/lib/api';
import { withMsg } from '@/lib/flash';
import { safeFrom } from '@/lib/words';
import { parseWalk, scopeQuery, itemHref } from '@/lib/walk';
import type { ReviewItemData } from '@/lib/types';

/**
 * End of a walk. There is no "finished" screen: the person goes straight back to where they started
 * (usually the shipment) and the count is shown there as a short notice. Skipped items stay in Review.
 */
export default async function ReviewDone({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const w = parseWalk(sp, (s) => safeFrom(s));
  const open = w.scope === 'doc' ? [] : await api<ReviewItemData[]>(`/review-items${scopeQuery(w)}`);
  // An item that appeared since the walk began (and was not visited) is offered, not hidden.
  const next = open.find((i) => !w.seen.includes(i.document_id));
  if (next) redirect(itemHref(next.document_id, w));
  const skipped = w.skip.length;
  const reviewed = Math.max(0, w.seen.length - skipped);
  const said = `Review finished: ${reviewed} ${reviewed === 1 ? 'item' : 'items'} reviewed${skipped ? `, ${skipped} skipped (still in Review)` : ''}.`;
  redirect(withMsg(w.from, said));
}
