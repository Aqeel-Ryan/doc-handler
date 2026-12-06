'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { reviewAction } from '@/lib/review';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

/**
 * "Looks right, ask the partners" (decision 23, merge 1): ONE button that says the request was checked and makes the partner drafts (the server's own readiness check still decides: a request that is not ready is refused with
 * the missing fields, the same 409 as ever). The Send of the partner requests stays a separate step, below. Goes through the one review function.
 */
export function LooksRight({ rfqId, ready, canEdit, started }: { rfqId: string; ready: boolean; canEdit: boolean; started: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setBusy(true); setErr(null);
    const r = await reviewAction({ kind: 'confirm', screen: 'check_request', field: 'request', shown: 'the request as read', confirmed: 'the request as read', shownFrom: null, act: () => apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/sourcing/start`, json('POST', {})).catch(() => null) });
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    router.refresh();
  }
  if (started) return <p className="status-line ok" role="status" data-testid="asked-partners"><Icon name="check" size={18} /><T>The partners were asked. Read each request below, then send it.</T></p>;
  return (
    <div className="stack" data-testid="looks-right-box">
      {!ready && <p className="muted" data-testid="looks-right-wait" style={{ margin: 0 }}><T>Fix what is listed above first: the partners are not asked until the request is ready.</T></p>}
      {err && <p className="form-error" role="alert">{err}</p>}
      <div><button type="button" className="button primary" data-testid="looks-right" disabled={busy || !canEdit || !ready} onClick={() => void go()}><Icon name="check" /><T>Looks right, ask the partners</T></button></div>
    </div>
  );
}
