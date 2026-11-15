'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';

export function OperatorSignIn() {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      setBusy(true); setErr(null);
      const r = await apiFetch('/operator/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: String(f.get('email') ?? '').trim(), password: String(f.get('password') ?? '') }) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      router.replace('/operator');
      router.refresh();
    }}>
      <label className="field"><span>Email</span><input className="input" name="email" type="email" autoComplete="username" required autoFocus /></label>
      <PasswordInput name="password" label="Password" autoComplete="current-password" />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}

export function OperatorSignOut() {
  const router = useRouter();
  return <button className="button" type="button" onClick={async () => { await apiFetch('/operator/sign-out', { method: 'POST' }); router.replace('/operator/sign-in'); router.refresh(); }}>Sign out</button>;
}

/** An action on a company or a person that needs a written reason (it goes to both audit trails). */
export function ReasonAction({ label, path, help, danger, small }: { label: string; path: string; help: string; danger?: boolean; small?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) return <button className={`button${danger ? ' danger' : ''}`} type="button" style={small ? { minBlockSize: 36 } : undefined} onClick={() => setOpen(true)}>{label}</button>;
  return (
    <form className="form-stack" noValidate style={{ textAlign: 'start', maxInlineSize: 360, marginInlineStart: 'auto' }} onSubmit={async (e) => {
      e.preventDefault();
      const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
      setBusy(true); setErr(null);
      const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason }) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      setOpen(false);
      router.refresh();
    }}>
      <p className="small muted" style={{ margin: 0 }}>{help}</p>
      <label className="field"><span>Reason (recorded)</span><input className="input" name="reason" maxLength={500} autoFocus /></label>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div className="actions">
        <button className={`button${danger ? ' danger' : ' primary'}`} type="submit" disabled={busy}>{busy ? 'Working…' : `Confirm: ${label}`}</button>
        <button className="button" type="button" onClick={() => { setOpen(false); setErr(null); }}>Cancel</button>
      </div>
    </form>
  );
}
