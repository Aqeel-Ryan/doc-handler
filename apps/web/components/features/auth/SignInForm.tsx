'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, forgetCsrf, json } from '@/lib/client';
import { safeFrom } from '@/lib/words';
import { PasswordInput } from '@/components/features/auth/PasswordInput';
import { T, useTr } from '@/components/T';

/** Step one: email and password. Step two (only when the person has two-step sign-in on): the code from the authenticator app, or a recovery code. */
export function SignInForm({ next }: { next: string | null }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<string | null>(null);
  const done = () => {
    forgetCsrf();
    router.replace(safeFrom(next, '/'));   // a path on this site only: not //host, not /\host
    router.refresh();
  };

  if (challenge) {
    return (
      <form className="form-stack" noValidate onSubmit={async (e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
        if (!code) return setErr(tr('Enter the code from your authenticator app.'));
        setBusy(true); setErr(null);
        const r = await apiFetch('/auth/mfa', json('POST', { challenge, code }));
        setBusy(false);
        if (!r.ok) {
          const text = await errorText(r);
          if (r.status === 410 || r.status === 429) setChallenge(null);
          return setErr(text);
        }
        done();
      }}>
        <p style={{ margin: 0 }}><T>Open your authenticator app and enter the 6-digit code for MARSA Spot. Lost your phone? Use one of your recovery codes instead.</T></p>
        <label className="field"><span><T>Code</T></span>
          <input className="input" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus required />
        </label>
        {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
        <button className="button primary block" type="submit" disabled={busy}>{busy ? tr('Checking…') : tr('Sign in')}</button>
      </form>
    );
  }

  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const email = String(f.get('email') ?? '').trim();
      const password = String(f.get('password') ?? '');
      if (!email || !password) return setErr(tr('Enter your email and password.'));
      setBusy(true); setErr(null);
      const r = await apiFetch('/auth/sign-in', json('POST', { email, password }));
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      const body = (await r.json().catch(() => ({}))) as { step?: string; challenge?: string };
      if (body.step === 'mfa' && body.challenge) return setChallenge(body.challenge);
      done();
    }}>
      <label className="field"><span><T>Your email</T></span>
        <input className="input" name="email" type="email" autoComplete="username" placeholder={tr('name@yourcompany.com')} required autoFocus dir="auto" />
      </label>
      <PasswordInput name="password" label={tr('Password')} autoComplete="current-password" placeholder={tr('Your password')} />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy}>{busy ? tr('Signing in…') : tr('Sign in')}</button>
      <Link href="/forgot-password" className="task-link" data-testid="forgot-link"><T>Forgot password?</T></Link>
    </form>
  );
}
