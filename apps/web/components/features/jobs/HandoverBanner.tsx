'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T, useTr } from '@/components/T';

interface State { id?: string; status: 'pending_email' | 'complete' | 'email_failed' | 'no_email' | null; error?: string | null; message_id?: string | null }

/** A handover is only "done" when the introduction email has gone: until then the job says so, and after a failure it says why and offers Retry. */
export function HandoverBanner({ jobId }: { jobId: string }) {
  const tr = useTr();
  const router = useRouter();
  const [s, setS] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { apiFetch(`/jobs/${jobId}/handover`).then((r) => (r.ok ? r.json() : null)).then(setS).catch(() => undefined); }, [jobId]);
  if (!s || (s.status !== 'pending_email' && s.status !== 'email_failed')) return null;
  async function retry() {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/job-handovers/${s!.id}/retry`, { method: 'POST' });
    const j = r.ok ? ((await r.json()) as { messageId: string; contentHash: string; problems: Array<{ text: string; fix: string }> }) : null;
    if (!j) { setBusy(false); setErr(await errorText(r)); return; }
    if (j.problems.length) { setBusy(false); setErr(`${j.problems[0]!.text} ${j.problems[0]!.fix}`); return; }
    const sent = await apiFetch(`/job-messages/${j.messageId}/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content_hash: j.contentHash }) });
    setBusy(false);
    if (!sent.ok) { setErr(await errorText(sent)); router.refresh(); return; }
    router.refresh();
    apiFetch(`/jobs/${jobId}/handover`).then((x) => x.json()).then(setS).catch(() => undefined);
  }
  return (
    <div className={s.status === 'email_failed' ? 'notice' : 'secondary'} role={s.status === 'email_failed' ? 'alert' : undefined} data-testid="handover-banner" data-status={s.status} style={{ margin: '0 0 12px' }}>
      {s.status === 'email_failed'
        ? <><b><T>Handover email failed</T></b> <span dir="auto">{s.error}</span> <button className="button" disabled={busy} onClick={retry} data-testid="handover-retry"><T>Retry</T></button></>
        : <><T>The handover is waiting for the introduction to the customer to be approved and sent.</T> <a href="/tasks" className="link">{tr('Open Tasks')}</a></>}
      {err && <p className="form-error" role="alert" style={{ margin: '6px 0 0' }}>{err}</p>}
    </div>
  );
}
