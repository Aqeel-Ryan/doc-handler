'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { Checklist, ChecklistRow, ChecklistState } from '@/lib/types';
import { StatusPill, type Tone } from '@/components/ui';
import type { IconName } from '@/components/ui';
import { T, useTr } from '@/components/T';

const STATE: Record<ChecklistState, { word: string; tone: Tone; icon: IconName }> = {
  missing: { word: 'Missing', tone: 'need', icon: 'alert' },
  received: { word: 'Received', tone: 'wait', icon: 'clock' },
  to_review: { word: 'To review', tone: 'need', icon: 'eye' },
  problem: { word: 'Problem', tone: 'need', icon: 'alert' },
  complete: { word: 'Complete', tone: 'ok', icon: 'check' },
};
const needsAttention = (r: ChecklistRow) => r.state !== 'complete';

/** "5 of 7 received", a thin bar, and the documents that need attention. Complete ones are folded away until "Show all". */
export function DocumentsChecklist({ checklist: c, shipmentId, docTypes, canAdd, from }: { checklist: Checklist; shipmentId: string; docTypes: Array<{ id: string; label: string }>; canAdd: boolean; from: string }) {
  const tr = useTr();
  const router = useRouter();
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const shown = all ? c.rows : c.rows.filter(needsAttention);
  const hidden = c.rows.length - c.rows.filter(needsAttention).length;
  const pct = c.total ? Math.round((c.received / c.total) * 100) : 0;
  const unused = docTypes.filter((t) => !c.rows.some((r) => r.key === `manual:${t.id}` || r.key === t.id || r.key.endsWith(`:${t.id}`)));

  async function add() {
    if (!pick) return;
    setErr(null);
    const r = await apiFetch(`/shipments/${shipmentId}/expected-documents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc_type: pick }) });
    if (!r.ok) return setErr(await errorText(r));
    setPick(''); setAdding(false); router.refresh();
  }
  async function remove(key: string) {
    await apiFetch(`/shipments/${shipmentId}/expected-documents/${key.replace('manual:', '')}`, { method: 'DELETE' });
    router.refresh();
  }

  return (
    <section className="doc-checklist" aria-labelledby="docs-h">
      <div className="checklist-head">
        <h2 id="docs-h"><T>Documents</T></h2>
        {c.total > 0 && <span className="checklist-count">{c.required_known ? tr('{received} of {total} received', { received: c.received, total: c.total }) : tr('{total} received', { total: c.total })}</span>}
      </div>
      {c.required_known && c.total > 0 && (
        <div className="checklist-bar" role="progressbar" aria-valuemin={0} aria-valuemax={c.total} aria-valuenow={c.received} aria-label={tr('Required documents received')}><i style={{ inlineSize: `${pct}%` }} /></div>
      )}
      {!c.required_known && <p className="secondary" style={{ margin: '6px 0' }}><T>Required documents not set for this shipment type.</T></p>}
      {shown.length > 0 && (
        <ul className="checklist-rows">
          {shown.map((r) => {
            const s = STATE[r.state];
            return (
              <li key={r.key} className={`checklist-row ${r.state}`} title={r.basis ?? undefined}>
                <span className="cl-name">{r.document_id ? <Link href={`/review/${r.document_id}?scope=doc&from=${encodeURIComponent(from)}`}>{r.label}</Link> : r.label}</span>
                <StatusPill tone={s.tone} icon={s.icon}>{s.word}</StatusPill>
                <span className="cl-meta muted small">{r.version ? `v${r.version}` : ''}{r.version && r.source ? ' · ' : ''}{r.source ?? ''}</span>
                {r.manual && canAdd && <button className="button link small" aria-label={tr('Remove {label} from the list', { label: r.label })} onClick={() => remove(r.key)}><T>Remove</T></button>}
              </li>
            );
          })}
        </ul>
      )}
      {shown.length === 0 && c.total > 0 && <p className="secondary" style={{ margin: '6px 0' }}><T>Everything on the list is complete.</T></p>}
      <div className="checklist-actions">
        {hidden > 0 && <button className="button link" onClick={() => setAll(!all)} aria-expanded={all}>{all ? tr('Show only what needs attention') : tr('Show all ({length})', { length: c.rows.length })}</button>}
        {canAdd && !adding && <button className="button link" onClick={() => setAdding(true)}><T>Add expected document</T></button>}
      </div>
      {adding && (
        <div className="inline" style={{ marginBlockStart: 8 }}>
          <select className="input" aria-label={tr('Document type to expect')} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value=""><T>Choose a document…</T></option>
            {unused.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <button className="btn primary" disabled={!pick} onClick={add}><T>Add</T></button>
          <button className="button" onClick={() => { setAdding(false); setPick(''); }}><T>Cancel</T></button>
        </div>
      )}
      {err && <p className="form-error" role="alert">{err}</p>}
    </section>
  );
}
