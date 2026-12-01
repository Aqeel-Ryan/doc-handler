'use client';
import { apiFetch } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fmtInZone } from '@/lib/format';
import { RetentionControl } from '@/components/features/settings/RetentionControl';
import { T, useTr } from '@/components/T';

export interface PurgePreview {
  retentionDays: number;
  candidates: Array<{ id: string; reference: string; created_at: string; archived_at: string; archived_by: string | null; documents: number; findings: number }>;
  archivedNotDue: { count: number; oldest: string | null };
  history: Array<{ reference: string; shipment_created_at: string; archived_at: string; purged_at: string; purged_by: string; documents: number; files_deleted: number; files_failed: number; pending: number }>;
}

/**
 * The list is the dry run: nothing is deleted until a purge button is pressed. Purge all needs the
 * number of shipments typed back, so a stale screen cannot purge more than it showed.
 */
export function PurgePanel({ p }: { p: PurgePreview }) {
  const tr = useTr();
  const router = useRouter();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function post(path: string, body?: unknown, key = path) {
    setBusy(key);
    setMsg(null);
    const r = await apiFetch(`/purge/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}),
    });
    setBusy(null);
    const b = await r.json().catch(() => null);
    if (!r.ok) return setMsg(b?.message ?? `HTTP ${r.status}`);
    const results = Array.isArray(b) ? b : [{ ok: true, ...b }];
    setMsg(results.map((x) => (x.ok ? `Purged ${x.reference}: ${x.documents} document(s), ${x.filesDeleted} file(s)${x.filesFailed ? `, ${x.filesFailed} pending retry` : ''}` : `Failed ${x.reference}: ${x.error}`)).join(' · '));
    setTyped('');
    router.refresh();
  }

  const n = p.candidates.length;
  return (
    <>
      <div className="body">
        <RetentionControl days={p.retentionDays} />
        <p className="small" style={{ marginBlockEnd: 0 }}>
          <T>Deleting removes the stored files and all document, reading and problem data. A record of the reference, dates,
          document count and who deleted it is kept. The audit trail is not changed, so earlier entries keep what they recorded.
          A file also attached to another shipment is kept for that shipment.</T>
        </p>
        {p.archivedNotDue.count > 0 && (
          <p className="muted small">{p.archivedNotDue.count} <T>more archived shipment(s) are not yet past retention.</T></p>
        )}
      </div>
      <table>
        <thead><tr><th><T>Due for purge (dry run)</T></th><th><T>Archived</T></th><th><T>Documents</T></th><th><T>Problems</T></th><th></th></tr></thead>
        <tbody>
          {p.candidates.map((c) => (
            <tr key={c.id}>
              <td className="mono">{c.reference}</td>
              <td className="small">{fmtInZone(c.archived_at)} · {c.archived_by ?? '?'}</td>
              <td>{c.documents}</td>
              <td>{c.findings}</td>
              <td style={{ textAlign: 'end' }}>
                <button className="btn small danger" disabled={!!busy} onClick={() => post(`shipments/${c.id}`, undefined, c.id)}>
                  {busy === c.id ? tr('Purging…') : tr('Purge')}
                </button>
              </td>
            </tr>
          ))}
          {n === 0 && <tr><td colSpan={5} className="empty"><T>Nothing is due for purge.</T></td></tr>}
        </tbody>
      </table>
      {n > 1 && (
        <div className="body">
          <form className="inline" onSubmit={(e) => { e.preventDefault(); post('all', { expected_count: Number(typed) }, 'all'); }}>
            <span className="small"><T>Type</T> <b>{n}</b> <T>to purge all listed shipments:</T></span>
            <input className="mono" style={{ inlineSize: 60 }} value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={tr('Number of shipments to purge')} />
            <button className="btn small danger" type="submit" disabled={!!busy || Number(typed) !== n}>{busy === 'all' ? tr('Purging…') : tr('Purge {n}', { n })}</button>
          </form>
        </div>
      )}
      {msg && <div className="body"><div className="notice info" role="status">{msg}</div></div>}
      {p.history.length > 0 && (
        <details className="body">
          <summary className="small muted" style={{ cursor: 'pointer' }}><T>Purge history (</T>{p.history.length})</summary>
          <table>
            <thead><tr><th><T>Reference</T></th><th><T>Created</T></th><th><T>Archived</T></th><th><T>Purged</T></th><th><T>Docs</T></th><th><T>Files</T></th></tr></thead>
            <tbody>
              {p.history.map((h, i) => (
                <tr key={i} className="small">
                  <td className="mono">{h.reference}</td>
                  <td>{fmtInZone(h.shipment_created_at)}</td>
                  <td>{fmtInZone(h.archived_at)}</td>
                  <td>{fmtInZone(h.purged_at)} · {h.purged_by}</td>
                  <td>{h.documents}</td>
                  <td>{h.files_deleted}{h.pending ? tr(' ({pending} pending)', { pending: h.pending }) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </>
  );
}
