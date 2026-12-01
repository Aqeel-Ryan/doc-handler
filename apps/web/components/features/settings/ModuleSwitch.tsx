'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

/** The Owner's two switches for one module: start its trial (once) or switch it off. Switching off keeps the data. */
export function ModuleSwitch({ module, status, trialAvailable }: { module: string; status: string; trialAvailable: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async (action: 'trial' | 'off') => {
    if (action === 'off' && !window.confirm(tr('Switch this module off? Nothing is deleted; its data is back when it is switched on again.'))) return;
    setBusy(true); setErr(null);
    const r = await apiFetch(`/settings/modules/${module}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  };
  return (
    <div className="actions" data-testid="module-switch">
      {status === 'off' && trialAvailable && <button className="button primary" disabled={busy} onClick={() => go('trial')} data-testid="module-trial"><T>Start a free trial</T></button>}
      {status !== 'off' && <button className="button" disabled={busy} onClick={() => go('off')} data-testid="module-off"><T>Switch off</T></button>}
      {err && <span className="form-error" role="alert">{err}</span>}
    </div>
  );
}
