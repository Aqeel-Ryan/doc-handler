'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { T, useTr } from '@/components/T';

/** The same answer for every address (the server never says whether it has an account). */
export function ForgotPasswordForm() {
  const tr = useTr();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <div className="form-stack" data-testid="forgot-done">
        <p style={{ margin: 0 }} role="status"><T>If that address has an account, we have sent a link to it. It works once and expires in 30 minutes.</T></p>
        <Link href="/sign-in" className="task-link"><T>Back to sign in</T></Link>
      </div>
    );
  }
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const email = String(new FormData(e.currentTarget).get('email') ?? '').trim();
      if (!email) return setErr(tr('Enter your email address.'));
      setBusy(true); setErr(null);
      const r = await apiFetch('/auth/forgot-password', json('POST', { email }));
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      setDone(true);
    }}>
      <label className="field"><span><T>Your email</T></span>
        <input className="input" name="email" type="email" autoComplete="username" placeholder={tr('name@yourcompany.com')} required autoFocus dir="auto" />
      </label>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy} data-testid="forgot-submit">{busy ? tr('Sending…') : tr('Send me a link')}</button>
      <Link href="/sign-in" className="task-link"><T>Back to sign in</T></Link>
    </form>
  );
}
