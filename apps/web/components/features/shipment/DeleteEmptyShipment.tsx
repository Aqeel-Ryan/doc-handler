'use client';
import { apiFetch } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fill, type Dict } from '@/lib/i18n';

/** Inline delete for a shipment with no documents (mistakes, tests). Non-empty shipments are archived instead. */
export function DeleteEmptyShipment({ id, reference, d }: { id: string; reference: string; d: Dict }) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!confirm) return <button className="btn small danger" onClick={() => setConfirm(true)}>{d.delete_}</button>;
  return (
    <span className="confirm small">
      {fill(d.confirmDelete, { ref: reference })}{' '}
      <button className="btn small danger" onClick={async () => {
        const r = await apiFetch(`/shipments/${id}`, { method: 'DELETE' });
        if (!r.ok) return setErr((await r.json().catch(() => null))?.message ?? `HTTP ${r.status}`);
        router.refresh();
      }}>{d.yes}</button>{' '}
      <button className="btn small" onClick={() => setConfirm(false)}>{d.no}</button>
      {err && <div className="notice">{err}</div>}
    </span>
  );
}
