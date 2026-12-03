'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Customer } from '@/lib/types';
import { Card, Icon, Latin } from '@/components/ui';
import { T, useTr } from '@/components/T';

type Saved = { ok: boolean; text: string } | null;

/** One customer: its details, the account owner (the Owner sets it; a new RFQ from this customer goes to that person), and its contacts. */
export function CustomerView({ customer, isOwner, people }: { customer: Customer; isOwner: boolean; people: Array<{ id: string; name: string }> }) {
  const tr = useTr();
  const router = useRouter();
  const [name, setName] = useState(customer.name);
  const [country, setCountry] = useState(customer.country ?? '');
  const [language, setLanguage] = useState(customer.language ?? 'en');
  const [owner, setOwner] = useState(customer.accountOwner?.id ?? '');
  const [msg, setMsg] = useState<Saved>(null);
  const [busy, setBusy] = useState(false);
  const [c, setC] = useState({ name: '', email: '', phone: '' });
  const [cMsg, setCMsg] = useState<Saved>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setMsg({ ok: false, text: tr('Type the customer name.') });
    setBusy(true); setMsg(null);
    const body: Record<string, unknown> = { name: name.trim(), language, country: country.trim().toUpperCase() || undefined };
    if (isOwner) body.accountOwnerId = owner || null;
    const r = await apiFetch(`/customers/${encodeURIComponent(customer.id)}`, json('PATCH', body)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setMsg({ ok: true, text: tr('Saved') }); router.refresh();
  }
  async function addContact(e: React.FormEvent) {
    e.preventDefault();
    if (!c.name.trim()) return setCMsg({ ok: false, text: tr('Type the contact name.') });
    setCMsg(null);
    const r = await apiFetch(`/customers/${encodeURIComponent(customer.id)}/contacts`, json('POST', { name: c.name.trim(), email: c.email.trim() || undefined, phone: c.phone.trim() || undefined })).catch(() => null);
    if (!r || !r.ok) return setCMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setC({ name: '', email: '', phone: '' }); setCMsg({ ok: true, text: tr('Added') }); router.refresh();
  }
  const Result = ({ r }: { r: Saved }) => (r ? <span className={`status-line ${r.ok ? 'ok' : 'bad'}`} role={r.ok ? 'status' : 'alert'}><Icon name={r.ok ? 'check' : 'alert'} size={18} />{r.text}</span> : null);

  return (
    <div className="stack">
      <Card as="section" className="section-card" aria-labelledby="cd-h">
        <h2 id="cd-h"><T>Details</T></h2>
        <form className="form-stack" onSubmit={save} noValidate data-testid="customer-edit">
          <label className="field"><span><T>Company name</T></span><input className="input" name="name" dir="auto" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <div className="row-2">
            <label className="field"><span><T>Country (two letters)</T></span><input className="input" name="country" dir="ltr" maxLength={2} value={country} onChange={(e) => setCountry(e.target.value)} /></label>
            <label className="field"><span><T>Language to write in</T></span>
              <select className="input" name="language" value={language} onChange={(e) => setLanguage(e.target.value)}><option value="en">{tr('English')}</option><option value="ar">{tr('العربية')}</option></select></label>
          </div>
          <label className="field"><span><T>Account owner</T></span>
            {isOwner ? (
              <select className="input" name="accountOwnerId" value={owner} onChange={(e) => setOwner(e.target.value)}>
                <option value="">{tr('Nobody')}</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            ) : <span dir="auto" data-testid="account-owner">{customer.accountOwner?.name ?? tr('Nobody')}</span>}
            <span className="hint-text"><T>A new RFQ from this customer goes to the account owner. Only the Owner can set it.</T></span>
          </label>
          <div className="save-row"><button type="submit" className="button primary" disabled={busy} data-testid="customer-save"><T>Save</T></button><Result r={msg} /></div>
        </form>
      </Card>

      <Card as="section" className="section-card" aria-labelledby="cc-h">
        <h2 id="cc-h"><T>Contacts</T></h2>
        {customer.contacts.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No contacts yet.</T></p> : (
          <ul className="plain-list" data-testid="contacts">{customer.contacts.map((p) => <li key={p.id}><b dir="auto">{p.name}</b> {p.email && <Latin>{p.email}</Latin>} {p.phone && <span dir="ltr" className="muted">{p.phone}</span>}</li>)}</ul>
        )}
        <form className="inline-form" onSubmit={addContact} noValidate>
          <label className="field"><span><T>Contact name</T></span><input className="input" name="contactName" dir="auto" value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} /></label>
          <label className="field"><span><T>Email</T></span><input className="input" type="email" name="contactEmail" dir="ltr" value={c.email} onChange={(e) => setC({ ...c, email: e.target.value })} /></label>
          <label className="field"><span><T>Phone</T></span><input className="input" name="contactPhone" dir="ltr" value={c.phone} onChange={(e) => setC({ ...c, phone: e.target.value })} /></label>
          <button type="submit" className="button"><Icon name="plus" /><T>Add contact</T></button>
        </form>
        <Result r={cMsg} />
      </Card>
    </div>
  );
}
