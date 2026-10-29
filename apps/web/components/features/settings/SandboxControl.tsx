'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { StatusPill } from '@/components/ui';

const PHRASE = 'SEND TO CUSTOMERS';

/** Owner only. Sandbox is the default; Live needs the phrase typed back and is written to the audit log. */
export function SandboxControl({ sandbox }: { sandbox: boolean }) {
  const router = useRouter();
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState<string | null>(null);
  async function set(body: unknown) {
    setErr(null);
    const r = await apiFetch('/settings/sandbox', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) return setErr(await errorText(r));
    setTyped('');
    router.refresh();
  }
  return sandbox ? (
    <form className="form-stack" onSubmit={(e) => { e.preventDefault(); set({ sandbox: false, confirm: typed }); }}>
      <div className="actions"><StatusPill tone="wait">Sandbox</StatusPill><span>Messages go only to the Owner&apos;s own address, with [SANDBOX] in the subject.</span></div>
      <label className="field"><span>To send to real customers, type {PHRASE}</span>
        <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
      {err && <p className="form-error" role="alert">{err}</p>}
      <div><button className="button danger" type="submit" disabled={typed !== PHRASE}>Switch to Live</button></div>
    </form>
  ) : (
    <div className="form-stack">
      <div className="actions"><StatusPill tone="need">Live</StatusPill><span>Messages go to the real recipients.</span></div>
      <div><button className="button" onClick={() => set({ sandbox: true })}>Back to Sandbox</button></div>
      {err && <p className="form-error" role="alert">{err}</p>}
    </div>
  );
}
