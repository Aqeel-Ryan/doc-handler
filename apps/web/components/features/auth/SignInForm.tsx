'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';
import { T, useTr } from '@/components/T';

/** The "New company? Register it" link is hidden for now (1 Dec 2026). The /register page itself still works for anyone with its address; set this to true to show the link again. */
const SHOW_REGISTER_LINK = false;

const json = { 'content-type': 'application/json' };

export function SignInForm({ next }: { next: string | null }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const done = () => {
    const safe = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
    router.replace(safe);
    router.refresh();
  };

  if (challenge) {
    return (
      <form className="form-stack" noValidate onSubmit={async (e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
        if (!code) return setErr('Enter the code from your authenticator app.');
        setBusy(true); setErr(null);
        const r = await apiFetch('/auth/sign-in/mfa', { method: 'POST', headers: json, body: JSON.stringify({ challenge, code }) });
        setBusy(false);
        if (!r.ok) {
          const text = await errorText(r);
          if (r.status === 410) setChallenge(null);
          return setErr(text);
        }
        done();
      }}>
        <p style={{ margin: 0 }}><T>Open your authenticator app and enter the 6-digit code for MARSA. Lost your phone? Use one of your recovery codes instead.</T></p>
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
      if (!email || !password) return setErr('Enter your email and password.');
      setBusy(true); setErr(null); setUnconfirmed(null);
      const r = await apiFetch('/auth/sign-in', { method: 'POST', headers: json, body: JSON.stringify({ email, password }) });
      setBusy(false);
      if (r.status === 403) setUnconfirmed(email);
      if (!r.ok) return setErr(await errorText(r));
      const body = (await r.json().catch(() => ({}))) as { mfa?: boolean; challenge?: string };
      if (body.mfa && body.challenge) return setChallenge(body.challenge);
      done();
    }}>
      <label className="field"><span><T>Your email</T></span>
        <input className="input" name="email" type="email" autoComplete="username" placeholder={tr('name@yourcompany.com')} required autoFocus />
      </label>
      <PasswordInput name="password" label={tr('Password')} autoComplete="current-password" placeholder={tr('Your password')} />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {unconfirmed && <p className="small muted" style={{ margin: 0 }}><T>No email? Sign in to the app on the device where you registered and ask for another from your Account page, or</T> <Link href="/forgot-password" className="task-link"><T>reset your password</T></Link><T>: that also confirms your address.</T></p>}
      <button className="button primary block" type="submit" disabled={busy}>{busy ? tr('Signing in…') : tr('Sign in')}</button>
      <p style={{ margin: 0, textAlign: 'center' }}><Link href="/forgot-password" className="task-link"><T>I forgot my password</T></Link></p>
      {SHOW_REGISTER_LINK && <p className="small muted" style={{ margin: 0, textAlign: 'center' }}><T>New company?</T> <Link href="/register" className="task-link"><T>Register it</T></Link></p>}
    </form>
  );
}
