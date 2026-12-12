'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';
import { T, useTr } from '@/components/T';

/** The new password, sent with the link's token. It signs nobody in: the person goes to sign in (and gives their code if they have two-step sign-in on). */
export function ResetPasswordForm({ token }: { token: string }) {
  const tr = useTr();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <div className="form-stack" data-testid="reset-done">
        <p style={{ margin: 0 }} role="status"><T>Your password is changed. You were signed out everywhere. Sign in with the new password.</T></p>
        <Link href="/sign-in" className="button primary block"><T>Go to sign in</T></Link>
      </div>
    );
  }
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const password = String(new FormData(e.currentTarget).get('password') ?? '');
      if (!password) return setErr(tr('Choose a new password.'));
      setBusy(true); setErr(null);
      const r = await apiFetch('/auth/reset-password', json('POST', { token, password }));
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      setDone(true);
    }}>
      <PasswordInput name="password" label={tr('New password')} autoComplete="new-password" placeholder={tr('A long password you will remember')} />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy} data-testid="reset-submit">{busy ? tr('Saving…') : tr('Save the new password')}</button>
      <Link href="/forgot-password" className="task-link"><T>Ask for a new link</T></Link>
    </form>
  );
}
