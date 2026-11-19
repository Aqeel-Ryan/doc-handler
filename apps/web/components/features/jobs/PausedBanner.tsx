'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtInZone } from '@/lib/format';

/**
 * The customer asked to cancel, so the job is paused: nothing is sent to partners or the customer and no timer runs. MARSA never cancels on a mail:
 * a person confirms the cancellation, or resumes the job if the customer did not mean it.
 */
export function PausedBanner({ jobId, paused, canWork }: { jobId: string; paused: { at: string; from: string }; canWork: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  async function post(path: string, body?: unknown) {
    setBusy(true); setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  return (
    <div className="notice" role="alert" style={{ display: 'grid', gap: 8, marginBlockEnd: 16 }}>
      <b>Paused: the customer asked to cancel.</b>
      <span>{paused.from} wrote on {fmtInZone(paused.at)}. Nothing is being sent to partners or the customer, and no timer touches this job. Partners already asked cannot be recalled.</span>
      {err && <span className="form-error" role="alert">{err}</span>}
      {canWork && !asking && (
        <div className="actions">
          <button className="button danger" type="button" disabled={busy} onClick={() => setAsking(true)}>Confirm the cancellation…</button>
          <button className="button" type="button" disabled={busy} onClick={() => post(`/jobs/${jobId}/resume`)}>They did not mean it: resume</button>
        </div>
      )}
      {canWork && asking && (
        <form className="actions" onSubmit={(e) => { e.preventDefault(); void post(`/jobs/${jobId}/cancel`, { reason: String(new FormData(e.currentTarget).get('reason') ?? '') }); }}>
          <label className="field" style={{ margin: 0 }}><span className="visually-hidden">Reason</span><input className="input" name="reason" maxLength={300} placeholder="Reason (recorded)" /></label>
          <button className="button danger" type="submit" disabled={busy}>Cancel the job</button>
          <button className="button" type="button" onClick={() => setAsking(false)}>Back</button>
        </form>
      )}
    </div>
  );
}
