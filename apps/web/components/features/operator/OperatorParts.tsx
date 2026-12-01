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

const MODULE_CHOICES: Array<[string, string]> = [['sales', 'Sales'], ['ops_docs', 'Operations & Documentation'], ['customs', 'Customs'], ['transport', 'Transport'], ['accounts', 'Accounts']];

/**
 * Set a company up for a customer: name, country, the first Owner's email and the modules. The Owner gets a one-time invite link (shown once here, to be sent to them yourself); they choose their own password.
 * The company starts on the internal plan (no limits, never invoiced) until a plan is chosen on its page.
 */
export function NewCompany() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ url: string; company: string; expires: string } | null>(null);
  if (link) {
    return (
      <div className="notice" role="status" style={{ display: 'grid', gap: 8, marginBlockEnd: 16 }} data-testid="new-company-link">
        <b>{link.company} is set up.</b>
        <span>Send the Owner this link. It works once, until {new Date(link.expires).toLocaleDateString()}, and lets them choose their own password. It is shown only now.</span>
        <input className="input" readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
        <div className="actions"><button className="button" type="button" onClick={() => { setLink(null); setOpen(false); router.refresh(); }}>Done</button></div>
      </div>
    );
  }
  if (!open) return <button className="button primary" type="button" data-testid="new-company" onClick={() => setOpen(true)}>New company</button>;
  return (
    <form className="form-stack" noValidate style={{ maxInlineSize: 460, marginBlockEnd: 16 }} onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const modules = f.getAll('module').map(String);
      const body = { company_name: String(f.get('company') ?? '').trim(), country: String(f.get('country') ?? '').trim().toUpperCase(), owner_email: String(f.get('email') ?? '').trim(), modules };
      if (modules.length === 0) return setErr('Choose at least one module.');
      setBusy(true); setErr(null);
      const r = await apiFetch('/operator/companies', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      const d = await r.json() as { invite_path: string; invite_expires_at: string };
      setLink({ url: `${window.location.origin}${d.invite_path}`, company: body.company_name, expires: d.invite_expires_at });
    }}>
      <label className="field"><span>Company name</span><input className="input" name="company" required autoFocus maxLength={120} /></label>
      <label className="field"><span>Country (two letters, e.g. QA)</span><input className="input" name="country" defaultValue="QA" required maxLength={2} /></label>
      <label className="field"><span>First Owner's email</span><input className="input" name="email" type="email" required /></label>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend>Modules</legend>
        {MODULE_CHOICES.map(([k, label]) => <label key={k} className="check-row"><input type="checkbox" name="module" value={k} defaultChecked={k === 'sales'} /><span>{label}</span></label>)}
      </fieldset>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div className="actions">
        <button className="button primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create company'}</button>
        <button className="button" type="button" onClick={() => { setOpen(false); setErr(null); }}>Cancel</button>
      </div>
    </form>
  );
}
