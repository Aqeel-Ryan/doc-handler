'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T, useTr } from '@/components/T';

/** Owner, only when extraction v2 is on: read this shipment's documents again. Says what it costs first; nothing happens until pressed. */
export function ReadAgain({ shipmentId, documents, note }: { shipmentId: string; documents: number; note: string }) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!documents) return null;
  async function go() {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/shipments/${shipmentId}/reextract`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setOpen(false); router.refresh();
  }
  return (
    <div style={{ marginBlockEnd: 10 }}>
      {!open ? <button className="button link" onClick={() => setOpen(true)}><T>Read documents again</T></button> : (
        <div className="notice info" role="group" aria-label={tr('Read documents again')}>
          <p style={{ margin: '0 0 8px' }}>{note}</p>
          <div className="actions"><button className="btn primary" disabled={busy} onClick={go}>{busy ? tr('Starting…') : tr('Read {documents} again', { documents })}</button><button className="button" onClick={() => setOpen(false)}><T>Cancel</T></button></div>
          {err && <p className="form-error" role="alert">{err}</p>}
        </div>
      )}
    </div>
  );
}
