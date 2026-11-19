'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';

/** Follows the link from the confirmation email. Done by a click on the page, not on load, so a mail scanner opening the link cannot spend it. */
export function VerifyEmail({ token }: { token: string }) {
  const [state, setState] = useState<'ready' | 'busy' | 'ok' | string>('ready');
  if (state === 'ok') return <p className="notice ok" role="status">Thank you. Your email address is confirmed. <Link href="/sign-in">Sign in</Link></p>;
  return (
    <div className="form-stack">
      <p style={{ margin: 0 }}>Confirm that this is your email address for MARSA.</p>
      {state !== 'ready' && state !== 'busy' && <p className="form-error" role="alert" style={{ margin: 0 }}>{state}</p>}
      <button className="button primary block" disabled={state === 'busy'} onClick={async () => {
        setState('busy');
        const r = await apiFetch(`/auth/verify-email/${encodeURIComponent(token)}`, { method: 'POST' });
        setState(r.ok ? 'ok' : await errorText(r));
      }}>Confirm my email</button>
    </div>
  );
}
