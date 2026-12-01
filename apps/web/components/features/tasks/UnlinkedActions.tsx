'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T, useTr } from '@/components/T';

/** For documents that belong to no job: link them to a job that has no file yet, or make a job for them. Both are recorded on the job and in the audit log. */
export function UnlinkedActions({ shipmentId }: { shipmentId: string }) {
  const tr = useTr();
  const router = useRouter();
  const [jobs, setJobs] = useState<Array<{ id: string; reference: string; customer_name: string | null }> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function open() {
    const r = await apiFetch('/jobs');
    const all = r.ok ? ((await r.json()) as Array<{ id: string; reference: string; customer_name: string | null; shipment_id: string | null; status: string }>) : [];
    setJobs(all.filter((j) => !j.shipment_id && j.status === 'open'));
  }
  async function link(jobId: string) {
    setErr(null);
    const r = await apiFetch(`/shipments/${shipmentId}/link-job`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ job_id: jobId }) });
    if (!r.ok) return setErr(await errorText(r));
    router.push(`/jobs/${jobId}?step=documents`);
  }
  async function create() {
    setErr(null);
    const r = await apiFetch(`/shipments/${shipmentId}/create-job`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    if (!r.ok) return setErr(await errorText(r));
    const j = (await r.json()) as { id: string };
    router.push(`/jobs/${j.id}?step=documents`);
  }
  return (
    <span className="actions" data-testid="unlinked-actions" onClick={(e) => e.stopPropagation()}>
      {jobs === null ? <button className="button small" data-testid="link-to-job" onClick={open}><T>Link to a job</T></button> : (
        <select aria-label={tr('Link to a job')} data-testid="link-job-select" defaultValue="" onChange={(e) => e.target.value && void link(e.target.value)}>
          <option value="" disabled>{jobs.length ? tr('Choose a job') : tr('No job without a file')}</option>
          {jobs.map((j) => <option key={j.id} value={j.id}>{j.reference}{j.customer_name ? ` · ${j.customer_name}` : ''}</option>)}
        </select>
      )}
      <button className="button small" data-testid="create-job" onClick={create}><T>Create a job</T></button>
      {err && <span className="form-error" role="alert">{err}</span>}
    </span>
  );
}
