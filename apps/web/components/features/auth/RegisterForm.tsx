'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';

const COUNTRIES: Array<[string, string]> = [
  ['QA', 'Qatar'], ['AE', 'United Arab Emirates'], ['SA', 'Saudi Arabia'], ['KW', 'Kuwait'], ['BH', 'Bahrain'], ['OM', 'Oman'],
  ['IN', 'India'], ['PK', 'Pakistan'], ['GB', 'United Kingdom'], ['US', 'United States'], ['SG', 'Singapore'], ['CN', 'China'],
];

export function RegisterForm() {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const body = {
        company_name: String(f.get('company') ?? '').trim(), country: String(f.get('country') ?? ''),
        owner_name: String(f.get('name') ?? '').trim(), email: String(f.get('email') ?? '').trim(), password: String(f.get('password') ?? ''),
      };
      if (!body.company_name || !body.owner_name || !body.email || !body.password) return setErr('Fill in every field.');
      setBusy(true);
      setErr(null);
      const r = await apiFetch('/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      router.replace('/setup');
      router.refresh();
    }}>
      <label className="field"><span>Company name</span><input className="input" name="company" autoComplete="organization" placeholder="Al Noor Freight WLL" required autoFocus /></label>
      <label className="field"><span>Country</span>
        <select className="input" name="country" defaultValue="QA">{COUNTRIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select>
      </label>
      <label className="field"><span>Your name</span><input className="input" name="name" autoComplete="name" placeholder="First and last name" required /></label>
      <label className="field"><span>Your work email</span><input className="input" name="email" type="email" autoComplete="username" placeholder="name@yourcompany.com" required /></label>
      <PasswordInput name="password" label="Choose a password" autoComplete="new-password" placeholder="At least 10 characters" />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create my company'}</button>
    </form>
  );
}
