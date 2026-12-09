'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { countryName, flagEmoji } from '@/lib/rfq';
import type { Customer } from '@/lib/types';
import { Card, EmptyState, Icon, Latin } from '@/components/ui';
import { T, useLang, useTr } from '@/components/T';

interface ContactRow { name: string; email: string; phone: string }

/** "Possible duplicate of X" with "Not a duplicate": a person decides, nothing is merged. */
export function DuplicateNote({ path, other }: { path: string; other: { id: string; name: string } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function no() {
    setBusy(true);
    await apiFetch(path, json('POST', { otherId: other.id })).catch(() => null);
    setBusy(false);
    router.refresh();
  }
  return (
    <div className="small muted" data-testid="duplicate-note">
      <T>Possible duplicate of</T> <b dir="auto">{other.name}</b>{' '}
      <button type="button" className="button small" disabled={busy} data-testid="not-duplicate" onClick={() => void no()}><T>Not a duplicate</T></button>
    </div>
  );
}

export function CustomersView({ customers, q, canAdd = true }: { customers: Customer[]; q: string; canAdd?: boolean }) {
  const tr = useTr();
  const lang = useLang();
  const router = useRouter();
  const [term, setTerm] = useState(q);
  const [adding, setAdding] = useState(false);
  return (
    <div className="stack">
      <div className="controls-row toolbar">
        <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); router.push(`/customers?q=${encodeURIComponent(term.trim())}`); }}>
          <Icon name="search" size={18} />
          <input name="q" type="search" dir="auto" value={term} onChange={(e) => setTerm(e.target.value)} placeholder={tr('Search customers')} aria-label={tr('Search customers')} />
        </form>
        {canAdd && <button type="button" className="button primary" aria-expanded={adding} data-testid="add-customer" onClick={() => setAdding(!adding)}><Icon name="plus" /><T>New customer</T></button>}
      </div>
      {adding && <CreateCustomer onDone={() => { setAdding(false); router.refresh(); }} />}
      {customers.length === 0 ? (
        <div className="card" data-testid="customers-empty"><EmptyState title={<T>No customers found.</T>} icon="users"><p style={{ margin: 0 }}><T>Add a customer here, or a new one is added when an RFQ names a company.</T></p></EmptyState></div>
      ) : (
        <div className="data-table">
          <div className="table-wrap">
            <table className="stack-table" aria-label={tr('Customers')} data-testid="customers-table">
              <thead><tr><th><T>Name</T></th><th><T>Country</T></th><th><T>Language</T></th><th><T>Account owner</T></th><th><T>Contacts</T></th></tr></thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id} data-testid="customer-row">
                    <td>
                      <Link href={`/customers/${c.id}`} className="row-link"><Latin>{c.name}</Latin></Link>
                      {c.canEdit && (c.possibleDuplicates ?? []).map((d) => <DuplicateNote key={d.id} path={`/customers/${c.id}/not-duplicate`} other={d} />)}
                    </td>
                    <td data-label={tr('Country')}>{c.country ? <><span aria-hidden>{flagEmoji(c.country)}</span> {countryName(c.country, lang)}</> : ''}</td>
                    <td data-label={tr('Language')}>{c.language === 'ar' ? tr('العربية') : c.language === 'en' ? tr('English') : ''}</td>
                    <td data-label={tr('Account owner')}><span dir="auto">{c.accountOwner?.name ?? ''}</span></td>
                    <td data-label={tr('Contacts')}>{c.contacts.map((p) => p.name).join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function CreateCustomer({ onDone }: { onDone: () => void }) {
  const tr = useTr();
  const [name, setName] = useState('');
  const [country, setCountry] = useState('');
  const [language, setLanguage] = useState('en');
  const [contacts, setContacts] = useState<ContactRow[]>([{ name: '', email: '', phone: '' }]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setRow = (i: number, k: keyof ContactRow, v: string) => setContacts((cs) => cs.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setErr(tr('Type the customer name.'));
    if (country.trim() && !/^[A-Za-z]{2}$/.test(country.trim())) return setErr(tr('The country is two letters, for example QA.'));
    setBusy(true); setErr(null);
    const body = {
      name: name.trim(), country: country.trim().toUpperCase() || undefined, language,
      contacts: contacts.filter((c) => c.name.trim()).map((c) => ({ name: c.name.trim(), email: c.email.trim() || undefined, phone: c.phone.trim() || undefined })),
    };
    const r = await apiFetch('/customers', json('POST', body)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    onDone();
  }
  return (
    <Card as="section" className="section-card" aria-labelledby="newc-h">
      <h2 id="newc-h"><T>New customer</T></h2>
      <form className="form-stack" onSubmit={save} noValidate data-testid="customer-form">
        <label className="field"><span><T>Company name</T></span><input className="input" name="name" dir="auto" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <div className="row-2">
          <label className="field"><span><T>Country (two letters)</T></span><input className="input" name="country" dir="ltr" maxLength={2} value={country} onChange={(e) => setCountry(e.target.value)} /></label>
          <label className="field"><span><T>Language to write in</T></span>
            <select className="input" name="language" value={language} onChange={(e) => setLanguage(e.target.value)}><option value="en">{tr('English')}</option><option value="ar">{tr('العربية')}</option></select></label>
        </div>
        <fieldset className="field role-fieldset">
          <legend className="field-label"><T>Contacts</T></legend>
          {contacts.map((c, i) => (
            <div className="row-3" key={i}>
              <label className="field"><span><T>Contact name</T></span><input className="input" name={`contactName${i}`} dir="auto" value={c.name} onChange={(e) => setRow(i, 'name', e.target.value)} /></label>
              <label className="field"><span><T>Email</T></span><input className="input" type="email" name={`contactEmail${i}`} dir="ltr" value={c.email} onChange={(e) => setRow(i, 'email', e.target.value)} /></label>
              <label className="field"><span><T>Phone</T></span><input className="input" name={`contactPhone${i}`} dir="ltr" value={c.phone} onChange={(e) => setRow(i, 'phone', e.target.value)} /></label>
            </div>
          ))}
          <div><button type="button" className="button small" onClick={() => setContacts([...contacts, { name: '', email: '', phone: '' }])}><Icon name="plus" size={16} /><T>Add another contact</T></button></div>
        </fieldset>
        {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
        <div className="save-row"><button type="submit" className="button primary" disabled={busy} data-testid="customer-save"><T>Save the customer</T></button></div>
      </form>
    </Card>
  );
}
