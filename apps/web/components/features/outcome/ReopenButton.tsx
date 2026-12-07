'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { T, useTr } from '@/components/T';

/** "Reopen" on an archive row: asks first, then a person's click reopens the RFQ (it keeps its history). */
export function ReopenButton({ rfqId, reference }: { rfqId: string; reference: string }) {
  const tr = useTr();
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/reopen`, json('POST', {})).catch(() => null);
    setBusy(false);
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  if (!asking) return <button type="button" className="button" data-testid={`reopen-${reference}`} onClick={() => setAsking(true)}><T>Reopen</T></button>;
  return (
    <span className="row-wrap">
      <button type="button" className="button primary" disabled={busy} data-testid={`reopen-yes-${reference}`} onClick={() => void go()}><T>Yes, reopen it</T></button>
      <button type="button" className="button" disabled={busy} onClick={() => setAsking(false)}><T>No</T></button>
      {err && <span className="form-error" role="alert">{err}</span>}
    </span>
  );
}
