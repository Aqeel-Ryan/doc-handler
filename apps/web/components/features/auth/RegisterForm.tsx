'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';
import { T, useTr } from '@/components/T';

const COUNTRIES: Array<[string, string]> = [
  ['QA', 'Qatar'], ['AE', 'United Arab Emirates'], ['SA', 'Saudi Arabia'], ['KW', 'Kuwait'], ['BH', 'Bahrain'], ['OM', 'Oman'],
  ['IN', 'India'], ['PK', 'Pakistan'], ['GB', 'United Kingdom'], ['US', 'United States'], ['SG', 'Singapore'], ['CN', 'China'],
];

export function RegisterForm({ only = null, allowed = null }: { only?: string | null; allowed?: string[] | null }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ALL_CHOICES: Array<[string, string, string]> = [
    ['sales', tr('Sales'), tr('Enquiries, rate sheets, quotes and follow-ups')], ['ops_docs', tr('Operations & Documentation'), tr('Document checklist and chasing, consistency checks, bookings, tracking')],
    ['customs', tr('Customs'), tr('Declarations, tariff codes, duties and the filing pack')], ['transport', tr('Transport'), tr('Trucking: hauliers, truck bookings, delivery')], ['accounts', tr('Accounts'), tr('Charges, invoices and payables')],
  ];
  const MODULE_CHOICES = allowed ? ALL_CHOICES.filter(([k]) => allowed.includes(k)) : ALL_CHOICES;
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const body = {
        company_name: String(f.get('company') ?? '').trim(), country: String(f.get('country') ?? ''),
        owner_name: String(f.get('name') ?? '').trim(), email: String(f.get('email') ?? '').trim(), password: String(f.get('password') ?? ''), modules: f.getAll('module').map(String),
      };
      if (body.modules.length === 0) return setErr('Choose at least one module.');
      if (!body.company_name || !body.owner_name || !body.email || !body.password) return setErr('Fill in every field.');
      setBusy(true);
      setErr(null);
      const r = await apiFetch('/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      router.replace('/setup');
      router.refresh();
    }}>
      <label className="field"><span><T>Company name</T></span><input className="input" name="company" autoComplete="organization" placeholder={tr('Al Noor Freight WLL')} required autoFocus /></label>
      <label className="field"><span><T>Country</T></span>
        <select className="input" name="country" defaultValue="QA">{COUNTRIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select>
      </label>
      <label className="field"><span><T>Your name</T></span><input className="input" name="name" autoComplete="name" placeholder={tr('First and last name')} required /></label>
      <label className="field"><span><T>Your work email</T></span><input className="input" name="email" type="email" autoComplete="username" placeholder={tr('name@yourcompany.com')} required /></label>
      <fieldset className="field" data-testid="register-modules" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend><T>What do you want to use?</T></legend>
        {MODULE_CHOICES.map(([k, label, what]) => <label key={k} className="check-row"><input type="checkbox" name="module" value={k} defaultChecked={!only || only === k} data-testid={`register-module-${k}`} /><span><b>{label}</b><br /><span className="small muted">{what}</span></span></label>)}
        <span className="small muted"><T>Everything else (Inbox, document reading, Tasks, Jobs, the assistant) is always included. You can start another module's trial later.</T></span>
      </fieldset>
      <PasswordInput name="password" label={tr('Choose a password')} autoComplete="new-password" placeholder={tr('At least 10 characters')} />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <button className="button primary block" type="submit" disabled={busy}>{busy ? tr('Creating…') : tr('Create my company')}</button>
    </form>
  );
}
