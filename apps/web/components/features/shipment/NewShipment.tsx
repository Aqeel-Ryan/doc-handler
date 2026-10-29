'use client';
import { apiFetch, errorText } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Dict } from '@/lib/i18n';

export function NewShipment({ d, autoFocus = false, onCreated }: { d: Dict; autoFocus?: boolean; onCreated?: (s: { id: string; reference: string }) => void }) {
  const router = useRouter();
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      // Explicit message instead of the browser's easy-to-miss "required" bubble.
      if (!ref.trim()) return setErr(d.enterReference);
      setBusy(true);
      setErr(null);
      const r = await apiFetch('/shipments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reference: ref.trim() }) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      const s = await r.json();
      if (onCreated) return onCreated(s);
      router.push(`/shipments/${s.id}`);
      router.refresh();
    }}>
      <label className="field">
        <span>Shipment reference</span>
        <input value={ref} onChange={(e) => { setRef(e.target.value); setErr(null); }} autoFocus={autoFocus} maxLength={64} placeholder="For example SH-2041"
          aria-invalid={!!err} aria-describedby={err ? 'new-shipment-error' : undefined} />
      </label>
      {err && <span id="new-shipment-error" className="form-error" role="alert">{err}</span>}
      <div><button className="button primary" type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add the shipment'}</button></div>
    </form>
  );
}
