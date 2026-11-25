'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T, useTr } from '@/components/T';

export interface SalesManagerOption { id: string; name: string; role_label: string; open_items: number }

/**
 * Who is overseeing this enquiry. Everyone who can see the job sees the name. The Owner, Managers and Sales managers (the people the server lets allocate: it sends them the list) also get the
 * picker: choose a Sales manager, press Allocate. A task is made for that person and the change is in the audit log and the job's history.
 */
export function AllocateControl({ jobId, current, managers, compact = false }: { jobId: string; current: { user_id: string; name: string } | null; managers: SalesManagerOption[] | null; compact?: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [pick, setPick] = useState(current?.user_id ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(userId: string | null) {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/allocate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user_id: userId }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  return (
    <div className={compact ? 'allocate compact' : 'allocate'} data-testid="allocation">
      <div className="allocate-now"><b><T>Allocated to</T></b>{' '}{current ? <span data-testid="allocated-to" dir="auto">{current.name}</span> : <span className="muted" data-testid="allocated-to"><T>Not allocated yet</T></span>}</div>
      {managers && (
        <div className="allocate-pick">
          <label className="field" style={{ margin: 0 }}><span className="visually-hidden"><T>Sales manager</T></span>
            <select className="input" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={tr('Sales manager')} data-testid="allocate-select">
              <option value="">{tr('Choose a Sales manager')}</option>
              {managers.map((m) => <option key={m.id} value={m.id}>{tr('{name}, {role} · {n} open', { name: m.name, role: m.role_label, n: m.open_items })}</option>)}
            </select></label>
          <button className="button primary small" disabled={busy || !pick || pick === current?.user_id} onClick={() => save(pick)} data-testid="allocate-save">{current ? <T>Reassign</T> : <T>Allocate</T>}</button>
          {current && <button className="button small" disabled={busy} onClick={() => { setPick(''); save(null); }}><T>Remove</T></button>}
        </div>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}
