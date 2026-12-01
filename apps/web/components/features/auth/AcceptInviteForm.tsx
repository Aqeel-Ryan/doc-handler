'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';
import { T, useTr } from '@/components/T';

export function AcceptInviteForm({ token }: { token: string }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const display_name = String(f.get('name') ?? '').trim();
      const password = String(f.get('password') ?? '');
      if (!display_name || !password) return setErr('Enter your name and choose a password.');
      setBusy(true);
      setErr(null);
      const r = await apiFetch(`/auth/invite/${encodeURIComponent(token)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ display_name, password }) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      router.replace('/today');
      router.refresh();
    }}>
      <label className="field"><span><T>Your name</T></span><input className="input" name="name" autoComplete="name" placeholder={tr('First and last name')} required autoFocus /></label>
      <PasswordInput name="password" label={tr('Choose a password')} autoComplete="new-password" placeholder={tr('At least 10 characters')} />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy}>{busy ? tr('Creating…') : tr('Create my account')}</button>
    </form>
  );
}
