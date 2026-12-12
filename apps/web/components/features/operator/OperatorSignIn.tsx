'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, forgetCsrf, json } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';
import { T, useTr } from '@/components/T';

type Step = { kind: 'password' } | { kind: 'code'; challenge: string } | { kind: 'setup'; challenge: string; secret: string; otpauth: string };

/** The operator's two steps. The password alone never signs in: a code from the authenticator app is always asked for, and the first time it is set up here. */
export function OperatorSignIn() {
  const tr = useTr();
  const router = useRouter();
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const done = () => { forgetCsrf(); router.replace('/operator'); router.refresh(); };
  const fail = async (r: Response) => { const t = await errorText(r); if (r.status === 410 || r.status === 429) setStep({ kind: 'password' }); setErr(t); };

  if (step.kind === 'code') {
    return (
      <form className="form-stack" noValidate onSubmit={async (e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
        if (!code) return setErr(tr('Enter the code from your authenticator app.'));
        setBusy(true); setErr(null);
        const r = await apiFetch('/operator/auth/mfa', json('POST', { challenge: step.challenge, code }));
        setBusy(false);
        if (!r.ok) return fail(r);
        done();
      }}>
        <p style={{ margin: 0 }}><T>Open your authenticator app and enter the 6-digit code for the MARSA operator account.</T></p>
        <label className="field"><span><T>Code</T></span><input className="input" name="code" inputMode="numeric" autoComplete="one-time-code" dir="ltr" autoFocus required /></label>
        {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
        <button className="button primary block" type="submit" disabled={busy}>{busy ? tr('Checking…') : tr('Sign in')}</button>
      </form>
    );
  }
  if (step.kind === 'setup') {
    return (
      <form className="form-stack" noValidate onSubmit={async (e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
        if (!code) return setErr(tr('Type the 6-digit code.'));
        setBusy(true); setErr(null);
        const r = await apiFetch('/operator/auth/setup/confirm', json('POST', { challenge: step.challenge, code }));
        setBusy(false);
        if (!r.ok) return fail(r);
        done();
      }}>
        <p style={{ margin: 0 }}><T>Two-step sign-in is required for the operator. Set it up now.</T></p>
        <p style={{ margin: 0 }}><T>1. In your authenticator app, add an account and type in this key.</T></p>
        <div className="secret-box" data-testid="operator-mfa-secret" dir="ltr">{step.secret}</div>
        <p className="small muted" style={{ margin: 0 }}><T>Or paste this whole address, if the app asks for one.</T></p>
        <div className="secret-box" data-testid="operator-mfa-otpauth" dir="ltr">{step.otpauth}</div>
        <label className="field"><span><T>2. Type the 6-digit code the app shows</T></span><input className="input" name="code" inputMode="numeric" autoComplete="one-time-code" dir="ltr" autoFocus /></label>
        {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
        <button className="button primary block" type="submit" disabled={busy}>{busy ? tr('Checking…') : tr('Turn on and sign in')}</button>
      </form>
    );
  }
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const email = String(f.get('email') ?? '').trim(), password = String(f.get('password') ?? '');
      if (!email || !password) return setErr(tr('Enter your email and password.'));
      setBusy(true); setErr(null);
      const r = await apiFetch('/operator/auth/sign-in', json('POST', { email, password }));
      if (!r.ok) { setBusy(false); return fail(r); }
      const b = (await r.json().catch(() => ({}))) as { step?: string; challenge?: string };
      if (b.step === 'setup' && b.challenge) {
        const s = await apiFetch('/operator/auth/setup/start', json('POST', { challenge: b.challenge }));
        setBusy(false);
        if (!s.ok) return fail(s);
        const k = (await s.json()) as { secret: string; otpauth: string };
        return setStep({ kind: 'setup', challenge: b.challenge, secret: k.secret, otpauth: k.otpauth });
      }
      setBusy(false);
      if (b.step === 'mfa' && b.challenge) return setStep({ kind: 'code', challenge: b.challenge });
      setErr(tr('Something went wrong. Try again.'));
    }}>
      <label className="field"><span><T>Your email</T></span><input className="input" name="email" type="email" autoComplete="username" required autoFocus dir="auto" /></label>
      <PasswordInput name="password" label={tr('Password')} autoComplete="current-password" />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy}>{busy ? tr('Signing in…') : tr('Continue')}</button>
    </form>
  );
}
