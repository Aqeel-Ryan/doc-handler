'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { StatusPill } from '@/components/ui';
import { T } from '@/components/T';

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
      <div className="actions"><StatusPill tone="wait"><T>Sandbox</T></StatusPill><span><T>Messages go only to the Owner&apos;s own address, with [SANDBOX] in the subject.</T></span></div>
      <label className="field"><span><T>To send to real customers, type</T> {PHRASE}</span>
        <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
      {err && <p className="form-error" role="alert">{err}</p>}
      <div><button className="button danger" type="submit" disabled={typed !== PHRASE}><T>Switch to Live</T></button></div>
    </form>
  ) : (
    <div className="form-stack">
      <div className="actions"><StatusPill tone="need"><T>Live</T></StatusPill><span><T>Messages go to the real recipients.</T></span></div>
      <div><button className="button" onClick={() => set({ sandbox: true })}><T>Back to Sandbox</T></button></div>
      {err && <p className="form-error" role="alert">{err}</p>}
    </div>
  );
}
