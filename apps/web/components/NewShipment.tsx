'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Dict } from '@/lib/i18n';

export function NewShipment({ d, autoFocus = false }: { d: Dict; autoFocus?: boolean }) {
  const router = useRouter();
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className="inline" noValidate onSubmit={async (e) => {
      e.preventDefault();
      // Explicit message instead of the browser's easy-to-miss "required" bubble.
      if (!ref.trim()) return setErr(d.enterReference);
      setBusy(true);
      setErr(null);
      const r = await fetch('/api/proxy/shipments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reference: ref.trim() }) });
      setBusy(false);
      if (!r.ok) return setErr((await r.json().catch(() => null))?.message ?? `HTTP ${r.status}`);
      const { id } = await r.json();
      router.push(`/shipments/${id}`);
      router.refresh(); // the rail lists the new file
    }}>
      <input placeholder={d.reference} value={ref} onChange={(e) => { setRef(e.target.value); setErr(null); }} aria-label={d.reference} autoFocus={autoFocus} maxLength={64} />
      <button className="btn primary" type="submit" disabled={busy}>{busy ? '…' : d.newShipment}</button>
      {err && <span className="small" role="alert" style={{ color: 'var(--danger)' }}>{err}</span>}
    </form>
  );
}
