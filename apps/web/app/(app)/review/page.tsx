import Link from 'next/link';
import { api } from '@/lib/api';
import { DOC_LABEL, fmtInZone, reasonText } from '@/lib/format';
import { Card, Chip, EmptyState, StatusPill } from '@/components/ui';

interface Task { id: string; kind: string; reason: { message?: string }; created_at: string; document_id: string; doc_type: string | null; shipment_id: string; shipment_reference: string; filename: string }

/** The button on each review item: what the person does there. */
const ACTION: Record<string, string> = {
  classification_triage: 'Set the type', extraction_review: 'Confirm values', manual_verification: 'Check by hand', match_conflict: 'Check the shipment', subtype_choice: 'Choose draft or final',
};

const KIND: Record<string, string> = {
  classification_triage: 'Document type', extraction_review: 'Confirm values', manual_verification: 'Check by hand', match_conflict: 'Wrong shipment?', subtype_choice: 'Draft or final?',
};

/**
 * Review: every shipment (within what you can see) with items waiting for review, and a count each.
 * Opening one shows its review items exactly as the review queue listed them; the review screen itself is unchanged.
 */
export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ shipment?: string }> }) {
  const { shipment } = await searchParams;
  const tasks = await api<Task[]>('/review-tasks');

  if (shipment) {
    const mine = tasks.filter((t) => t.shipment_id === shipment);
    const ref = mine[0]?.shipment_reference;
    return (
      <>
        <p><Link href="/review">← All shipments with items to review</Link></p>
        <div className="page-head"><h1>{ref ?? 'Review'}</h1><StatusPill tone="need">{mine.length} to review</StatusPill></div>
        <div className="panel table-wrap">
          <table className="stack-table">
            <thead><tr><th>Document</th><th>Why</th><th>Since</th><th className="action-col"><span className="visually-hidden">What to do</span></th></tr></thead>
            <tbody>
              {mine.map((x) => (
                <tr key={x.id}>
                  <td><Link href={`/review/${x.document_id}`}>{x.doc_type ? DOC_LABEL[x.doc_type] : 'Not sure what it is yet'}</Link><div className="mono small muted">{x.filename}</div></td>
                  <td>{reasonText(x.reason?.message, x.doc_type)}</td>
                  <td className="small nowrap">{fmtInZone(x.created_at)}</td>
                  <td className="action-col"><Link className="button primary small" href={`/review/${x.document_id}`}>{ACTION[x.kind] ?? KIND[x.kind] ?? x.kind}</Link></td>
                </tr>
              ))}
              {mine.length === 0 && <tr><td colSpan={4}><EmptyState title="Nothing waiting for review on this shipment." /></td></tr>}
            </tbody>
          </table>
        </div>
      </>
    );
  }

  const byShipment = new Map<string, { id: string; reference: string; count: number; kinds: Set<string>; oldest: string }>();
  for (const t of tasks) {
    const cur = byShipment.get(t.shipment_id) ?? { id: t.shipment_id, reference: t.shipment_reference, count: 0, kinds: new Set<string>(), oldest: t.created_at };
    cur.count++;
    cur.kinds.add(KIND[t.kind] ?? t.kind);
    if (t.created_at < cur.oldest) cur.oldest = t.created_at;
    byShipment.set(t.shipment_id, cur);
  }
  const rows = [...byShipment.values()].sort((a, b) => b.count - a.count || a.reference.localeCompare(b.reference));

  return (
    <>
      <div className="page-head"><h1>Review</h1></div>
      <p className="secondary">Documents a person needs to check, by shipment.</p>
      {rows.length === 0 ? (
        <Card><EmptyState title="Nothing is waiting for review." /></Card>
      ) : (
        <ul className="task-list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {rows.map((r) => (
            <Card as="li" key={r.id} className="waiting-row">
              <StatusPill tone="need">{r.count}</StatusPill>
              <div>
                <b>{r.reference}</b>
                <div className="chips" style={{ marginBlockStart: 6 }}>{[...r.kinds].map((k) => <Chip key={k}>{k}</Chip>)}</div>
              </div>
              <Link className="button" href={`/review?shipment=${r.id}`}>Open review items</Link>
            </Card>
          ))}
        </ul>
      )}
    </>
  );
}
