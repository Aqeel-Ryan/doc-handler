'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T, useTr } from '@/components/T';

/**
 * How a Sales job ends. Won: the booking is confirmed (shown only when the company has no Operations to hand the job to; with Operations the job is handed on). Lost: the customer declined,
 * any time while the job is with Sales. A person does it; the reason is recorded on the job.
 */
export function JobOutcome({ jobId, canWon }: { jobId: string; canWon: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [asking, setAsking] = useState<'won' | 'lost' | null>(null);
  async function close(outcome: 'won' | 'lost', reason: string) {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/${outcome}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  return (
    <div style={{ display: 'grid', gap: 8, marginBlockEnd: 16 }} data-testid="job-outcome">
      {err && <span className="form-error" role="alert">{err}</span>}
      {!asking && (
        <div className="actions" style={{ alignItems: 'center' }}>
          {canWon && <button className="button primary" type="button" disabled={busy} data-testid="mark-won" onClick={() => setAsking('won')}><T>Mark as won</T></button>}
          <span className="small muted"><T>Customer not going ahead? This closes the job and records why.</T></span>
          <button className="button" type="button" disabled={busy} data-testid="mark-lost" onClick={() => setAsking('lost')}><T>Mark as lost</T></button>
        </div>
      )}
      {asking && (
        <form className="actions" onSubmit={(e) => { e.preventDefault(); void close(asking, String(new FormData(e.currentTarget).get('reason') ?? '')); }}>
          <label className="field" style={{ margin: 0 }}><span className="visually-hidden"><T>Reason</T></span><input className="input" name="reason" maxLength={300} placeholder={tr('Note (recorded)')} /></label>
          <button className={asking === 'won' ? 'button primary' : 'button danger'} type="submit" disabled={busy}>{asking === 'won' ? <T>Close the job as won</T> : <T>Close the job as lost</T>}</button>
          <button className="button" type="button" onClick={() => setAsking(null)}><T>Back</T></button>
        </form>
      )}
    </div>
  );
}
