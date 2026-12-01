'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';
import { useTr } from '@/components/T';

export interface SupplierRow { supplier_key: string; name: string; holder: string | null; iban: string | null; account: string | null; bank: string | null; swift: string | null; confirmed_by: string | null; confirmed_at: string | null; confirm_reason: string | null; invoices: number; open_with_bank: number; contacts: Array<{ id: string; name: string | null; email: string }> }
const send = (method: string, path: string, body: unknown) => apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

function Row({ s, canConfirmBank }: { s: SupplierRow; canConfirmBank: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState(''); const [cname, setCname] = useState('');
  const [bank, setBank] = useState({ holder: s.holder ?? '', iban: s.iban ?? '', account: s.account ?? '', bank: s.bank ?? '', swift: s.swift ?? '' });
  const [reason, setReason] = useState('');
  const [editing, setEditing] = useState(false);
  const act = async (fn: () => Promise<Response>, after?: () => void) => { setBusy(true); setErr(null); const r = await fn(); setBusy(false); if (!r.ok) return setErr(await errorText(r)); after?.(); router.refresh(); };
  const clean = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.trim() || null]));
  return (
    <Card className="card-pad" data-testid="supplier-row" style={{ marginBlockEnd: 12 }}>
      <h2 style={{ margin: 0 }} dir="auto">{s.name}</h2>
      <p className="small muted">{s.invoices} {tr('invoices')}</p>
      <h3>{tr('Contacts')}</h3>
      {s.contacts.length === 0 ? <p className="small" data-testid="no-contacts">{tr('Nobody is saved for this supplier. A request to the supplier needs a saved contact.')}</p> : (
        <ul>{s.contacts.map((c) => <li key={c.id} dir="auto" data-testid="contact">{c.name ? `${c.name} · ` : ''}{c.email} <button className="button small" disabled={busy} onClick={() => act(() => send('POST', `/suppliers/contacts/${c.id}/remove`, {}))}>{tr('Remove')}</button></li>)}</ul>
      )}
      <div className="actions">
        <input className="input" name="contact-name" placeholder={tr('Name')} value={cname} onChange={(e) => setCname(e.target.value)} />
        <input className="input" name="contact-email" type="email" dir="ltr" placeholder={tr('Email')} value={email} onChange={(e) => setEmail(e.target.value)} />
        <button className="button" data-testid="add-contact" disabled={busy || !email} onClick={() => act(() => send('POST', '/suppliers/contacts', { supplier_name: s.name, name: cname || null, email }), () => { setEmail(''); setCname(''); })}>{tr('Save contact')}</button>
      </div>
      <h3>{tr('Confirmed bank details')}</h3>
      {s.iban || s.account ? (
        <p className="small" data-testid="bank-on-file" dir="auto">{[s.holder, s.iban ?? s.account, s.bank, s.swift].filter(Boolean).join(' · ')}<br /><span className="muted">{tr('Confirmed by')} {s.confirmed_by} · {s.confirmed_at ? new Date(s.confirmed_at).toLocaleDateString('en-GB') : ''}{s.confirm_reason ? ` · ${s.confirm_reason}` : ''}</span></p>
      ) : <p className="small" data-testid="no-bank">{tr('No bank details are confirmed for this supplier.')}</p>}
      {canConfirmBank ? (editing ? (
        <div data-testid="bank-form">
          {(['holder', 'iban', 'account', 'bank', 'swift'] as const).map((k) => <label key={k} className="field"><span>{k === 'holder' ? tr('Account name') : k === 'iban' ? tr('IBAN') : k === 'account' ? tr('Account number') : k === 'bank' ? tr('Bank') : tr('SWIFT')}</span><input className="input" name={`bank-${k}`} dir="ltr" value={bank[k]} onChange={(e) => setBank({ ...bank, [k]: e.target.value })} /></label>)}
          {(s.iban || s.account) && <label className="field"><span>{tr('Why these details replace the confirmed ones')}</span><input className="input" name="bank-reason" dir="auto" value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
          <button className="button primary" data-testid="confirm-bank" disabled={busy} onClick={() => act(() => send('PUT', '/suppliers/bank', { supplier_name: s.name, ...clean(bank), reason: reason || null }), () => { setEditing(false); setReason(''); })}>{tr('Confirm bank details')}</button>
        </div>
      ) : <button className="button" onClick={() => setEditing(true)}>{s.iban || s.account ? tr('Change bank details') : tr('Enter bank details')}</button>)
        : <p className="small muted">{tr('Only an Owner or Finance confirms bank details.')}</p>}
      {err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}

export function SupplierBook({ rows, canConfirmBank }: { rows: SupplierRow[]; canConfirmBank: boolean }) {
  const tr = useTr();
  if (!rows.length) return <p data-testid="no-suppliers">{tr('No supplier yet: they appear here when their first invoice is recorded.')}</p>;
  return <>{rows.map((s) => <Row key={s.supplier_key} s={s} canConfirmBank={canConfirmBank} />)}</>;
}
