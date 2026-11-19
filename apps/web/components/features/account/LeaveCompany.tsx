'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { PasswordInput } from '@/components/features/auth/PasswordInput';

/** Two-step: press the button, then confirm with the password. Nothing happens on the first press. */
export function LeaveCompany({ onlyOwnerHint }: { onlyOwnerHint: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) return <button className="button danger" type="button" onClick={() => setOpen(true)}>Delete my account…</button>;
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const password = String(new FormData(e.currentTarget).get('password') ?? '');
      if (!password) return setErr('Enter your password to confirm.');
      setBusy(true); setErr(null);
      const r = await apiFetch('/account/leave', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      router.replace('/sign-in');
      router.refresh();
    }}>
      {onlyOwnerHint && <p className="small muted" style={{ margin: 0 }}>If you are the only Owner, first make someone else an Owner on the Team page, or close the company below.</p>}
      <PasswordInput name="password" label="Your password" autoComplete="current-password" />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div className="actions">
        <button className="button danger" type="submit" disabled={busy}>{busy ? 'Deleting…' : 'Yes, delete my account'}</button>
        <button className="button" type="button" onClick={() => { setOpen(false); setErr(null); }}>Cancel</button>
      </div>
    </form>
  );
}

/** The Owner closes the whole company: type its name and give the password. */
export function CloseCompany({ company }: { company: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) return <button className="button danger" type="button" onClick={() => setOpen(true)}>Close the company…</button>;
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      setBusy(true); setErr(null);
      const r = await apiFetch('/company/close', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ company_name: String(f.get('name') ?? ''), password: String(f.get('password') ?? ''), reason: String(f.get('reason') ?? '') || null }) });
      setBusy(false);
      if (!r.ok) return setErr(await errorText(r));
      router.replace('/sign-in');
      router.refresh();
    }}>
      <label className="field"><span>Type <b>{company}</b> to confirm</span><input className="input" name="name" autoComplete="off" /></label>
      <label className="field"><span>Why? (optional)</span><input className="input" name="reason" maxLength={500} /></label>
      <PasswordInput name="password" label="Your password" autoComplete="current-password" />
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div className="actions">
        <button className="button danger" type="submit" disabled={busy}>{busy ? 'Closing…' : 'Close the company for everyone'}</button>
        <button className="button" type="button" onClick={() => { setOpen(false); setErr(null); }}>Cancel</button>
      </div>
    </form>
  );
}
