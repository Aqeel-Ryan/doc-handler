'use client';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T, useTr } from '@/components/T';

/** Shown while the address on the account is not confirmed: a new account cannot sign in again until it is. */
export function ConfirmEmail() {
  const tr = useTr();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="form-stack">
      <p style={{ margin: 0 }}><T>Your email address is not confirmed yet. We emailed you a link. Until you follow it you will not be able to sign in again after this session ends.</T></p>
      {msg && <p className={msg.ok ? 'notice ok' : 'form-error'} role={msg.ok ? 'status' : 'alert'} style={{ margin: 0 }}>{msg.text}</p>}
      <div><button className="button" onClick={async () => {
        const r = await apiFetch('/auth/verify-email-resend', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        setMsg(r.ok ? { ok: true, text: tr('Sent. Check your inbox.') } : { ok: false, text: await errorText(r) });
      }}><T>Send it again</T></button></div>
    </div>
  );
}
