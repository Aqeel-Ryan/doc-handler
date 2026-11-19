'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';

export interface MfaState { enabled: boolean; pending: boolean; recovery_left: number; required_by_company: boolean }
const json = { 'content-type': 'application/json' };

/** Two-step sign-in with an authenticator app. Set up by scanning (or typing) the key, confirming one code, and saving the recovery codes. */
export function TwoStep({ s, isOwner }: { s: MfaState; isOwner: boolean }) {
  const router = useRouter();
  const [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<Response>, ok: (b: any) => void) => {
    setBusy(true); setErr(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    ok(await r.json().catch(() => ({})));
    router.refresh();
  };

  if (codes) {
    return (
      <div className="form-stack">
        <p className="notice ok" role="status" style={{ margin: 0 }}>Two-step sign-in is on. Save these recovery codes somewhere safe. Each works once if you lose your phone. They are not shown again.</p>
        <pre className="card-pad" style={{ margin: 0, userSelect: 'all' }}>{codes.join('\n')}</pre>
        <div><button className="button primary" onClick={() => setCodes(null)}>I have saved them</button></div>
      </div>
    );
  }

  if (s.enabled) {
    return (
      <form className="form-stack" noValidate onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        run(() => apiFetch('/auth/mfa/disable', { method: 'POST', headers: json, body: JSON.stringify({ password: String(f.get('password') ?? ''), code: String(f.get('code') ?? '') }) }), () => undefined);
      }}>
        <p style={{ margin: 0 }}>On. You will be asked for a code from your authenticator app each time you sign in. {s.recovery_left} recovery code{s.recovery_left === 1 ? '' : 's'} left.</p>
        {s.required_by_company
          ? <p className="secondary" style={{ margin: 0 }}>Your company requires two-step sign-in, so it cannot be turned off.</p>
          : (
            <>
              <PasswordInput name="password" label="Password (to turn it off)" autoComplete="current-password" />
              <label className="field"><span>Current code or a recovery code</span><input className="input" name="code" inputMode="numeric" autoComplete="one-time-code" /></label>
              {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
              <div><button className="button" type="submit" disabled={busy}>Turn off</button></div>
            </>
          )}
      </form>
    );
  }

  if (setup) {
    return (
      <form className="form-stack" noValidate onSubmit={(e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get('code') ?? '');
        run(() => apiFetch('/auth/mfa/enable', { method: 'POST', headers: json, body: JSON.stringify({ code }) }), (b) => { setSetup(null); setCodes(b.recovery_codes); });
      }}>
        <p style={{ margin: 0 }}>1. In your authenticator app (Microsoft Authenticator, Google Authenticator, 1Password…), add an account and enter this key:</p>
        <pre className="card-pad" style={{ margin: 0, userSelect: 'all' }}>{setup.secret}</pre>
        <p className="small muted" style={{ margin: 0 }}>On a phone you can open this link instead: <a href={setup.otpauth}>add to my authenticator</a></p>
        <label className="field"><span>2. Enter the 6-digit code the app shows</span><input className="input" name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus /></label>
        {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
        <div><button className="button primary" type="submit" disabled={busy}>Turn on</button></div>
      </form>
    );
  }

  return (
    <div className="form-stack">
      <p style={{ margin: 0 }}>{s.required_by_company ? 'Your company requires two-step sign-in. Set it up to carry on.' : 'Off. Adds a code from your phone to signing in, so a stolen password is not enough.'}</p>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div><button className="button primary" disabled={busy} onClick={() => run(() => apiFetch('/auth/mfa/setup', { method: 'POST', headers: json, body: '{}' }), setSetup)}>Set up</button></div>
      {isOwner && !s.required_by_company && <RequireForCompany />}
    </div>
  );
}

function RequireForCompany() {
  const router = useRouter();
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Owner: <button className="task-link" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={async () => {
        if (!confirm('Require two-step sign-in for everyone in your company? People without it are held on this page until they set it up. Set it up for yourself first.')) return;
        await apiFetch('/auth/mfa/required', { method: 'POST', headers: json, body: JSON.stringify({ required: true }) });
        router.refresh();
      }}>require it for everyone</button>
    </p>
  );
}
