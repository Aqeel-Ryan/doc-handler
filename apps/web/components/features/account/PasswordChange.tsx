'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';
import { T, useTr } from '@/components/T';

export function PasswordChange() {
  const tr = useTr();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const f = new FormData(form);
      const current = String(f.get('current') ?? '');
      const next = String(f.get('next') ?? '');
      if (!current || !next) return setMsg({ ok: false, text: tr('Fill in both passwords.') });
      if (next !== String(f.get('again') ?? '')) return setMsg({ ok: false, text: tr('The two new passwords are not the same.') });
      setBusy(true);
      const r = await apiFetch('/auth/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ current, next }) });
      setBusy(false);
      if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
      form.reset();
      setMsg({ ok: true, text: tr('Password changed. You were signed out everywhere else.') });
    }}>
      <PasswordInput name="current" label={tr('Current password')} autoComplete="current-password" />
      <PasswordInput name="next" label={tr('New password (at least 10 characters)')} autoComplete="new-password" />
      <PasswordInput name="again" label={tr('New password again')} autoComplete="new-password" />
      {msg && <p className={msg.ok ? 'notice ok' : 'form-error'} role={msg.ok ? 'status' : 'alert'} style={{ margin: 0 }}>{msg.text}</p>}
      <div><button className="button primary" type="submit" disabled={busy}><T>Change password</T></button></div>
    </form>
  );
}

export function SignOutEverywhere() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button className="button" disabled={busy} onClick={async () => {
      setBusy(true);
      await apiFetch('/auth/sign-out-everywhere', { method: 'POST' });
      router.replace('/sign-in');
      router.refresh();
    }}><T>Sign out everywhere</T></button>
  );
}
