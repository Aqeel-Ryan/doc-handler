'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';

export function DevResetForm() {
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  if (done) return <p className="notice ok" role="status">If that email has an account, its password is now changed. Every other session was signed out. <Link href="/sign-in">Sign in</Link></p>;
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const email = String(f.get('email') ?? '').trim();
      const password = String(f.get('password') ?? '');
      if (!email || !password) return setErr('Enter the email and a new password.');
      if (password !== String(f.get('again') ?? '')) return setErr('The two passwords are not the same.');
      setBusy(true);
      setErr(null);
      const r = await apiFetch('/auth/dev-reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      setDone(true);
    }}>
      <label className="field"><span>Email</span><input className="input" name="email" type="email" autoComplete="username" required autoFocus /></label>
      <PasswordInput name="password" label="New password (at least 10 characters)" autoComplete="new-password" />
      <PasswordInput name="again" label="New password again" autoComplete="new-password" />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy}>Set the new password</button>
      <p style={{ margin: 0 }}><Link href="/sign-in">Back to sign in</Link></p>
    </form>
  );
}
