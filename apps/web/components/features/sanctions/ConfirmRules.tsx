'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';

/** Rules that came from the old built-in copy stay "unverified" until a person confirms them. */
export function ConfirmRules({ id, n, t, canConfirm }: { id: string; n: number; t: Record<string, string>; canConfirm: boolean }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span data-testid="unverified-rules">
      <b>{t.cr_unverified!.replace('{n}', String(n))}</b>{' '}
      {canConfirm && <button className="button" data-testid="confirm-rules" onClick={async () => { const r = await apiFetch(`/customs/rules/${id}/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); if (!r.ok) return setErr(await errorText(r)); router.refresh(); }}>{t.cr_confirm}</button>}
      {err && <span className="form-error" role="alert">{err}</span>}
    </span>
  );
}
