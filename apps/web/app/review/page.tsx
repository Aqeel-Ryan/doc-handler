import Link from 'next/link';
import { api, t } from '@/lib/api';
import { DOC_LABEL, fmtInZone } from '@/lib/format';

interface Task { id: string; kind: string; reason: { message?: string }; created_at: string; document_id: string; doc_type: string | null; shipment_reference: string; filename: string }

const KIND: Record<string, string> = {
  classification_triage: 'Document type', extraction_review: 'Confirm fields', manual_verification: 'Verify manually', match_conflict: 'Wrong shipment?', subtype_choice: 'Draft or final?',
};

export default async function ReviewQueue() {
  const d = await t();
  const tasks = await api<Task[]>('/review-tasks');
  return (
    <>
      <div className="page-head"><h1>{d.reviewQueue}</h1><span className="muted">{tasks.length} open</span></div>
      <div className="panel">
        <table>
          <thead><tr><th>Task</th><th>Document</th><th>Shipment</th><th>Why</th><th>Since</th></tr></thead>
          <tbody>
            {tasks.map((x) => (
              <tr key={x.id}>
                <td><Link href={`/review/${x.document_id}`}><span className="pill review">{KIND[x.kind] ?? x.kind}</span></Link></td>
                <td><Link href={`/review/${x.document_id}`}>{x.doc_type ? DOC_LABEL[x.doc_type] : 'Unclassified'}</Link><div className="mono small muted">{x.filename}</div></td>
                <td>{x.shipment_reference}</td>
                <td className="small">{x.reason?.message}</td>
                <td className="mono small">{fmtInZone(x.created_at)}</td>
              </tr>
            ))}
            {tasks.length === 0 && <tr><td colSpan={5} className="empty">{d.queueEmpty}</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
