'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { withMsg } from '@/lib/flash';
import { Icon } from '@/components/ui';
import { T } from '@/components/T';

export function RestoreButton({ id, reference }: { id: string; reference: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button className="button primary small" disabled={busy} onClick={async () => {
        setBusy(true);
        const r = await apiFetch(`/shipments/${id}/restore-deleted`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        setBusy(false);
        if (!r.ok) return setErr(await errorText(r));
        router.push(withMsg(`/shipments/${id}`, `${reference} restored.`));
        router.refresh();
      }}><Icon name="undo" /><T>Restore</T></button>
      {err && <p className="form-error" role="alert">{err}</p>}
    </>
  );
}
