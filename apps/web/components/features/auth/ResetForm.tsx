'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';
import { T, useTr } from '@/components/T';

export function ResetForm({ token }: { token: string }) {
  const tr = useTr();
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  if (done) return <p className="notice ok" role="status"><T>Your password is changed and every other session is signed out.</T> <Link href="/sign-in"><T>Sign in</T></Link></p>;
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
      <PasswordInput name="password" label={tr('New password (at least 10 characters)')} autoComplete="new-password" />
      <PasswordInput name="again" label={tr('New password again')} autoComplete="new-password" />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy}><T>Set the new password</T></button>
    </form>
  );
}
