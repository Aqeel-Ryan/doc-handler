'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { DepartmentInfo, JobDetailData } from '@/lib/types';

/** Move between steps, and "I'm done: hand this to the next department". The server checks everything again. */
export function JobActions({ job, catalogue }: { job: JobDetailData; catalogue: DepartmentInfo[] }) {
  const router = useRouter();
  const info = catalogue.find((c) => c.department === job.current_department)!;
  const at = info.stages.findIndex((s) => s.key === job.stage);
  const next = info.stages[at + 1];
  const prev = info.stages[at - 1];
  const [to, setTo] = useState(job.can_hand_to[0] ?? '');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isReturn = !!to && !info.next.includes(to);
  const canHand = job.status === 'open' && (isReturn || job.ready_to_hand_on);

  async function post(path: string, body: unknown) {
    setBusy(true);
    setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) { setErr(await errorText(r)); return false; }
    router.refresh();
    return true;
  }
  if (job.access === 'view') return <p className="secondary" style={{ margin: 0 }}>This job is with another department. You can follow it here, but only they can change it.</p>;
  return (
    <div className="form-stack">
      <div className="actions">
        {next && <button className="button primary" disabled={busy} onClick={() => post(`/jobs/${job.id}/stage`, { stage: next.key })}>Done: move to “{next.label}”</button>}
        {prev && <button className="button" disabled={busy} onClick={() => post(`/jobs/${job.id}/stage`, { stage: prev.key })}>Back to “{prev.label}”</button>}
      </div>
      {job.can_hand_to.length > 0 && (
        <div className="form-stack" style={{ borderBlockStart: '1px solid var(--hairline)', paddingBlockStart: 16 }}>
          <b>Done with your part? Pass it on.</b>
          <div className="grid-2">
            <label className="field"><span>Hand to</span>
              <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
                {job.can_hand_to.map((d) => <option key={d} value={d}>{catalogue.find((c) => c.department === d)?.label}{!info.next.includes(d) ? ' (send back)' : ''}</option>)}
              </select></label>
            <label className="field"><span>Note for them (optional)</span><input className="input" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="Anything they need to know" /></label>
          </div>
          {!canHand && <p className="small muted" style={{ margin: 0 }}>Finish “{info.stages.at(-1)!.label}” first. Then you can pass this job on.</p>}
          <div><button className="button primary" disabled={busy || !canHand || !to} onClick={async () => { if (await post(`/jobs/${job.id}/handoff`, { to, note: note || undefined })) router.push('/jobs'); }}>Hand to {catalogue.find((c) => c.department === to)?.short ?? 'next department'}</button></div>
        </div>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}
