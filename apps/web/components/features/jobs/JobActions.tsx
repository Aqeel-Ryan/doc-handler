'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { DepartmentInfo, JobDetailData } from '@/lib/types';
import { T, useTr } from '@/components/T';

/** Move between steps, and "I'm done: hand this to the next department". The server checks everything again. */
export function JobActions({ job, catalogue }: { job: JobDetailData; catalogue: DepartmentInfo[] }) {
  const tr = useTr();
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
  if (job.access === 'view') return <p className="secondary" style={{ margin: 0 }}><T>This job is with another department. You can follow it here, but only they can change it.</T></p>;
  return (
    <div className="form-stack">
      <div className="actions">
        {next && <button className="button primary" disabled={busy} onClick={() => post(`/jobs/${job.id}/stage`, { stage: next.key })}><T>Done: move to “</T>{next.label}”</button>}
        {prev && <button className="button" disabled={busy} onClick={() => post(`/jobs/${job.id}/stage`, { stage: prev.key })}><T>Back to “</T>{prev.label}”</button>}
      </div>
      {job.can_hand_to.length > 0 && (
        <div className="form-stack" style={{ borderBlockStart: '1px solid var(--hairline)', paddingBlockStart: 16 }}>
          <b><T>Done with your part? Pass it on.</T></b>
          <div className="grid-2">
            <label className="field"><span><T>Hand to</T></span>
              <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
                {job.can_hand_to.map((d) => <option key={d} value={d}>{catalogue.find((c) => c.department === d)?.label}{!info.next.includes(d) ? tr(' (send back)') : ''}</option>)}
              </select></label>
            <label className="field"><span><T>Note for them (optional)</T></span><input className="input" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder={tr('Anything they need to know')} /></label>
          </div>
          {!canHand && <p className="small muted" style={{ margin: 0 }}><T>Finish “</T>{info.stages.at(-1)!.label}<T>” first. Then you can pass this job on.</T></p>}
          <div><button className="button primary" disabled={busy || !canHand || !to} onClick={async () => { if (await post(`/jobs/${job.id}/handoff`, { to, note: note || undefined })) router.push('/jobs'); }}><T>Hand to</T> {catalogue.find((c) => c.department === to)?.short ?? tr('next department')}</button></div>
        </div>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}
