'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const inAYear = () => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() + 1); return iso(d); };

/** A new company: name, country, the Admin's email address and the two dates. The Admin's sign-up link is never shown here. */
export function AddCompanyForm() {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  if (added) {
    return (
      <Card className="card-pad" data-testid="operator-added">
        <h2><T>Company added</T></h2>
        <p><T vars={{ name: added }}>{"{name} is on the list with its access dates. The Admin's sign-up link is not shown here: it is sent to the Admin's address by the system email, which is switched on in the next release. Until then the owner gets a link on the server."}</T></p>
        <div className="row-actions"><Link className="button primary" href="/operator"><T>Back to the companies</T></Link></div>
      </Card>
    );
  }
  return (
    <Card className="card-pad" as="section">
      <form className="form-stack" noValidate style={{ maxInlineSize: 560 }} onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const v = (k: string) => String(f.get(k) ?? '').trim();
        if (!v('name') || !v('country') || !v('adminEmail') || !v('accessStart') || !v('accessEnd')) return setErr(tr('Fill in every field.'));
        setBusy(true); setErr(null);
        const r = await apiFetch('/operator/companies', json('POST', { name: v('name'), country: v('country'), adminEmail: v('adminEmail'), accessStart: v('accessStart'), accessEnd: v('accessEnd') }));
        setBusy(false);
        if (!r.ok) return setErr(await errorText(r));
        setAdded(v('name')); router.refresh();
      }}>
        <label className="field"><span><T>Company name</T></span><input className="input" name="name" required maxLength={200} autoFocus dir="auto" /></label>
        <label className="field"><span><T>Country (two letters, for example QA)</T></span><input className="input" name="country" required maxLength={2} defaultValue="QA" dir="ltr" style={{ maxInlineSize: 120 }} /></label>
        <label className="field"><span><T>The Admin's email address</T></span><input className="input" name="adminEmail" type="email" required dir="ltr" /></label>
        <div className="form-row">
          <label className="field"><span><T>Access starts</T></span><input className="input" name="accessStart" type="date" required defaultValue={iso(new Date())} dir="ltr" /></label>
          <label className="field"><span><T>Access ends</T></span><input className="input" name="accessEnd" type="date" required defaultValue={inAYear()} dir="ltr" /></label>
        </div>
        <p className="small muted" style={{ margin: 0 }}><T>On the end date MARSA stops reading the company's mailboxes. For 30 days after, its people can sign in, see their RFQs and export their data, but cannot create or send anything. Then the account is closed.</T></p>
        {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
        <div className="row-actions"><button className="button primary" type="submit" disabled={busy} data-testid="operator-add-submit">{busy ? tr('Adding…') : tr('Add the company')}</button><Link className="button" href="/operator"><T>Cancel</T></Link></div>
      </form>
    </Card>
  );
}
