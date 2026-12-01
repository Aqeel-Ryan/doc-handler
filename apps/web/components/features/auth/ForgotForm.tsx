'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T } from '@/components/T';

export function ForgotForm() {
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  if (sent) return <p className="notice ok" role="status"><T>If that address has an account, we have emailed it a link to choose a new password. The link works for one hour.</T> <Link href="/sign-in"><T>Back to sign in</T></Link></p>;
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const email = String(new FormData(e.currentTarget).get('email') ?? '').trim();
      if (!email) return setErr('Enter your email address.');
      setBusy(true); setErr(null);
      const r = await apiFetch('/auth/forgot-password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      setSent(true);
    }}>
      <label className="field"><span><T>Your email</T></span><input className="input" name="email" type="email" autoComplete="username" required autoFocus /></label>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy}><T>Email me a link</T></button>
      <p style={{ margin: 0 }}><Link href="/sign-in"><T>Back to sign in</T></Link></p>
    </form>
  );
}
