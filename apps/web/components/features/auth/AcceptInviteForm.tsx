'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, forgetCsrf, json } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';
import { useTr } from '@/components/T';

export function AcceptInviteForm({ token }: { token: string }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const displayName = String(f.get('name') ?? '').trim();
      const password = String(f.get('password') ?? '');
      if (!displayName || !password) return setErr(tr('Enter your name and choose a password.'));
      setBusy(true);
      setErr(null);
      const r = await apiFetch(`/invites/${encodeURIComponent(token)}/accept`, json('POST', { displayName, password }));
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      forgetCsrf();
      router.replace('/rfqs');
      router.refresh();
    }}>
      <label className="field"><span>{tr('Your name')}</span><input className="input" name="name" autoComplete="name" placeholder={tr('First and last name')} required autoFocus dir="auto" /></label>
      <PasswordInput name="password" label={tr('Choose a password')} autoComplete="new-password" placeholder={tr('A long password you will remember')} />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy}>{busy ? tr('Creating…') : tr('Create my account')}</button>
    </form>
  );
}
