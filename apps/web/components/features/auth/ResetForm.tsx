'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';

export function ResetForm({ token }: { token: string }) {
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  if (done) return <p className="notice ok" role="status">Your password is changed and every other session is signed out. <Link href="/sign-in">Sign in</Link></p>;
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const password = String(f.get('password') ?? '');
      if (!password) return setErr('Enter a new password.');
      if (password !== String(f.get('again') ?? '')) return setErr('The two passwords are not the same.');
      setBusy(true); setErr(null);
      const r = await apiFetch(`/auth/reset-password/${encodeURIComponent(token)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      setDone(true);
    }}>
      <PasswordInput name="password" label="New password (at least 10 characters)" autoComplete="new-password" />
      <PasswordInput name="again" label="New password again" autoComplete="new-password" />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy}>Set the new password</button>
    </form>
  );
}
