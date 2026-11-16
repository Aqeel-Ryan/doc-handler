'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';

export function SignInForm({ next, devReset }: { next: string | null; devReset: boolean }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const email = String(f.get('email') ?? '').trim();
      const password = String(f.get('password') ?? '');
      if (!email || !password) return setErr('Enter your email and password.');
      setBusy(true);
      setErr(null);
      const r = await apiFetch('/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      const safe = next && next.startsWith('/') && !next.startsWith('//') ? next : '/today';
      router.replace(safe);
      router.refresh();
    }}>
      <label className="field"><span>Your email</span>
        <input className="input" name="email" type="email" autoComplete="username" placeholder="name@yourcompany.com" required autoFocus />
      </label>
      <PasswordInput name="password" label="Password" autoComplete="current-password" placeholder="Your password" />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      {devReset
        ? <p style={{ margin: 0, textAlign: 'center' }}><Link href="/forgot-password" className="task-link">I forgot my password</Link></p>
        : null}
      <p className="small muted" style={{ margin: 0, textAlign: 'center' }}>New company? <Link href="/register" className="task-link">Register it</Link></p>
      <p className="small muted" style={{ margin: 0 }}>Can&apos;t get in? Ask the person who runs your MARSA account. They can reset your access.</p>
    </form>
  );
}
