'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';

export function AddressBox({ address, ready, canMake, t }: { address: string | null; ready: boolean; canMake: boolean; t: Record<string, string> }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!ready) return <p className="small" data-testid="forward-not-ready" dir="auto">{t.ob_not_ready}</p>;
  if (address) return (
    <div className="actions"><code data-testid="inbound-address" dir="ltr" style={{ padding: '6px 10px', background: 'var(--surface-2, #f4f4f4)', borderRadius: 6 }}>{address}</code>
      <button className="button" data-testid="copy-address" onClick={async () => { await navigator.clipboard?.writeText(address).catch(() => undefined); setCopied(true); }}>{t.ob_copy}</button>{copied && <span role="status">{t.ob_copied}</span>}</div>);
  return canMake ? (<><button className="button primary" data-testid="make-address" onClick={async () => { const r = await apiFetch('/onboarding/address', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); if (!r.ok) return setErr(await errorText(r)); router.refresh(); }}>{t.ob_make_address}</button>{err && <p className="form-error" role="alert">{err}</p>}</>) : null;
}
