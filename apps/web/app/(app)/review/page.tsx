import Link from 'next/link';
import { api, requireDepartmentFor, getTr } from '@/lib/api';
import { fmtInZone } from '@/lib/format';
import { itemWords, docName } from '@/lib/words';
import { startHref } from '@/lib/walk';
import type { ReviewItemData } from '@/lib/types';
import { ButtonLink, Card, Chip, EmptyState, StatusPill } from '@/components/ui';
import { BackLink } from '@/components/layout/BackLink';
import { T } from '@/components/T';

/**
 * Review: the shipments with something to confirm, and a count each. "Review" walks through one shipment's
 * items one at a time; "Review all" walks through every item. The review screen itself keeps its layout.
 */
export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ shipment?: string }> }) {
  const tr = await getTr();
  await requireDepartmentFor('files');
  const { shipment } = await searchParams;
  const items = await api<ReviewItemData[]>('/review-items');

  if (shipment) {
    const mine = items.filter((t) => t.shipment_id === shipment);
    const ref = mine[0]?.shipment_reference;
    return (
      <>
        <BackLink href="/review"><T>Review</T></BackLink>
        <div className="page-head">
          <h1>{ref ?? tr('Review')}</h1><StatusPill tone="need">{mine.length} <T>to review</T></StatusPill>
          {mine[0] && <ButtonLink variant="primary" href={startHref(mine[0].document_id, 'shipment', `/review?shipment=${shipment}`, shipment)}><T>Review</T></ButtonLink>}
        </div>
        <div className="panel table-wrap">
          <table className="stack-table">
            <thead><tr><th><T>Document</T></th><th><T>Open</T></th><th><T>Since</T></th><th className="action-col"><span className="visually-hidden"><T>Action</T></span></th></tr></thead>
            <tbody>
              {mine.map((x) => {
                const w = itemWords(x);
                return (
                  <tr key={x.document_id}>
                    <td><b>{docName(x)}</b><div className="mono small muted">{x.filename}</div></td>
                    <td><b>{w.title}</b><div className="small muted">{w.detail}</div></td>
                    <td className="small nowrap">{fmtInZone(x.since)}</td>
                    <td className="action-col"><Link className="button primary small" href={startHref(x.document_id, 'doc', `/review?shipment=${shipment}`, shipment)}><T>Review</T></Link></td>
                  </tr>
                );
              })}
              {mine.length === 0 && <tr><td colSpan={4}><EmptyState title={tr('Nothing to review on this shipment.')} /></td></tr>}
            </tbody>
          </table>
        </div>
      </>
    );
  }

  const byShipment = new Map<string, { id: string; reference: string; items: ReviewItemData[] }>();
  for (const t of items) {
    const cur = byShipment.get(t.shipment_id) ?? { id: t.shipment_id, reference: t.shipment_reference, items: [] };
    cur.items.push(t);
    byShipment.set(t.shipment_id, cur);
  }
  const rows = [...byShipment.values()].sort((a, b) => b.items.length - a.items.length || a.reference.localeCompare(b.reference));

  return (
    <>
      <div className="page-head">
        <h1><T>Review</T></h1>
        {items[0] && <ButtonLink variant="primary" href={startHref(items[0].document_id, 'all', '/review')}><T>Review all</T> {items.length}</ButtonLink>}
      </div>
      <p className="secondary"><T>Documents with values to confirm or a type to set, by shipment.</T></p>
      {rows.length === 0 ? (
        <Card><EmptyState title={tr('Nothing to review.')} /></Card>
      ) : (
        <ul className="task-list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {rows.map((r) => (
            <Card as="li" key={r.id} className="waiting-row">
              <StatusPill tone="need">{r.items.length}</StatusPill>
              <div>
                <b>{r.reference}</b>
                <div className="chips" style={{ marginBlockStart: 6 }}>{r.items.slice(0, 3).map((x) => <Chip key={x.document_id}>{itemWords(x).title}</Chip>)}{r.items.length > 3 && <Chip>+{r.items.length - 3} <T>more</T></Chip>}</div>
              </div>
              <span className="actions">
                <Link className="button primary" href={startHref(r.items[0]!.document_id, 'shipment', '/review', r.id)}><T>Review</T></Link>
              </span>
            </Card>
          ))}
        </ul>
      )}
    </>
  );
}
