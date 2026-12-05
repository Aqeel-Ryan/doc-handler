'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Customer } from '@/lib/types';
import { Card, Icon, Latin } from '@/components/ui';
import { T, useTr } from '@/components/T';

type Saved = { ok: boolean; text: string } | null;

/**
 * One customer: its details, the account owner (a new RFQ from this customer goes to that person), and its contacts. Coordinators read it (and the Owner, for the standing terms); its account owner changes it
 * (nobody owns it: any coordinator). The server checks again; this only hides what the reader cannot do.
 */
export function CustomerView({ customer, canSetTerms, meId, people }: { customer: Customer; canSetTerms: boolean; meId: string; people: Array<{ id: string; name: string }> }) {
  const tr = useTr();
  const canEdit = customer.canEdit === true;
  const iAmAccountOwner = customer.accountOwner?.id === meId;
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
    if (iAmAccountOwner) body.accountOwnerId = owner || null;   // the account owner may hand the customer on (to another coordinator) or let it go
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
  async function takeIt() {
    setBusy(true); setMsg(null);
    const r = await apiFetch(`/customers/${encodeURIComponent(customer.id)}`, json('PATCH', { accountOwnerId: meId })).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setOwner(meId); setMsg({ ok: true, text: tr('Saved') }); router.refresh();
  }
  // the Payment terms card: only while the company's switch is on (the API then sends customer.paymentTerms); the Owner edits, coordinators read
  const pt = customer.paymentTerms;
  const [t, setT] = useState({ kind: pt?.kind ?? '', days: pt?.days != null ? String(pt.days) : '', limit: pt?.creditLimit != null ? String(pt.creditLimit) : '', currency: pt?.creditCurrency ?? '', note: pt?.note ?? '', reviewOn: pt?.reviewOn ?? '' });
  const [tMsg, setTMsg] = useState<Saved>(null);
  async function saveTerms(e: React.FormEvent) {
    e.preventDefault();
    const days = t.days.trim() === '' ? null : Number(t.days), limit = t.limit.trim() === '' ? null : Number(t.limit.replace(/,/g, ''));
    if (days != null && (!Number.isInteger(days) || days < 0 || days > 365)) return setTMsg({ ok: false, text: tr('Credit days are a whole number from 0 to 365.') });
    if (limit != null && !(limit >= 0)) return setTMsg({ ok: false, text: tr('The credit limit is a number of zero or more.') });
    if (limit != null && !t.currency.trim()) return setTMsg({ ok: false, text: tr('Choose the currency of the credit limit.') });
    setTMsg(null);
    const r = await apiFetch(`/customers/${encodeURIComponent(customer.id)}`, json('PATCH', { paymentTerms: {
      kind: t.kind || null, days: t.kind === 'credit' ? days : null, creditLimit: limit, creditCurrency: t.currency.trim() ? t.currency.trim().toUpperCase() : null, note: t.note.trim() || null, reviewOn: t.reviewOn || null } })).catch(() => null);
    if (!r || !r.ok) return setTMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setTMsg({ ok: true, text: tr('Saved') }); router.refresh();
  }
  const kindWord = (k: string | null) => (k === 'advance' ? tr('Payment in advance') : k === 'on_delivery' ? tr('Payment on delivery') : k === 'credit' ? tr('Credit') : tr('None set'));
  const Result = ({ r }: { r: Saved }) => (r ? <span className={`status-line ${r.ok ? 'ok' : 'bad'}`} role={r.ok ? 'status' : 'alert'}><Icon name={r.ok ? 'check' : 'alert'} size={18} />{r.text}</span> : null);

  return (
    <div className="stack">
      <Card as="section" className="section-card" aria-labelledby="cd-h">
        <h2 id="cd-h"><T>Details</T></h2>
        {!canEdit && (
          <>
            <p className="notice" role="status" data-testid="customer-read-only"><T vars={{ name: customer.accountOwner?.name ?? '' }}>{'Only {name} (the account owner) can change this customer.'}</T></p>
            <dl className="facts" data-testid="customer-details">
              <div><dt><T>Company name</T></dt><dd dir="auto">{customer.name}</dd></div>
              <div><dt><T>Country (two letters)</T></dt><dd><Latin>{customer.country ?? ''}</Latin></dd></div>
              <div><dt><T>Language to write in</T></dt><dd>{customer.language === 'ar' ? tr('العربية') : tr('English')}</dd></div>
              <div><dt><T>Account owner</T></dt><dd dir="auto" data-testid="account-owner">{customer.accountOwner?.name ?? tr('Nobody')}</dd></div>
            </dl>
          </>
        )}
        {canEdit && <form className="form-stack" onSubmit={save} noValidate data-testid="customer-edit">
          <label className="field"><span><T>Company name</T></span><input className="input" name="name" dir="auto" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <div className="row-2">
            <label className="field"><span><T>Country (two letters)</T></span><input className="input" name="country" dir="ltr" maxLength={2} value={country} onChange={(e) => setCountry(e.target.value)} /></label>
            <label className="field"><span><T>Language to write in</T></span>
              <select className="input" name="language" value={language} onChange={(e) => setLanguage(e.target.value)}><option value="en">{tr('English')}</option><option value="ar">{tr('العربية')}</option></select></label>
          </div>
          <label className="field"><span><T>Account owner</T></span>
            {iAmAccountOwner ? (
              <select className="input" name="accountOwnerId" value={owner} onChange={(e) => setOwner(e.target.value)}>
                <option value="">{tr('Nobody')}</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            ) : <span dir="auto" data-testid="account-owner">{customer.accountOwner?.name ?? tr('Nobody')}</span>}
            <span className="hint-text"><T>A new RFQ from this customer goes to the account owner, who alone changes this customer and may hand it to another coordinator. A coordinator can take a customer that has none.</T></span>
          </label>
          {!iAmAccountOwner && customer.canTakeOwnership && <div><button type="button" className="button" disabled={busy} onClick={() => void takeIt()} data-testid="customer-take"><T>Make me the account owner</T></button></div>}
          <div className="save-row"><button type="submit" className="button primary" disabled={busy} data-testid="customer-save"><T>Save</T></button><Result r={msg} /></div>
        </form>}
      </Card>

      {pt && (
        <Card as="section" className="section-card" aria-labelledby="pt-h" data-testid="customer-terms">
          <h2 id="pt-h"><T>Payment terms</T></h2>
          <p className="lead"><T>Optional. These are this customer’s own terms; only the Owner sets them. A coordinator picks terms on a quotation from the company’s standard list, up to the days set here.</T></p>
          {canSetTerms ? (
            <form className="form-stack" onSubmit={saveTerms} noValidate>
              <div className="row-2">
                <label className="field"><span><T>Terms</T></span>
                  <select className="input" name="termsKind" value={t.kind} onChange={(e) => setT({ ...t, kind: e.target.value as typeof t.kind })}>
                    <option value="">{tr('None set')}</option><option value="advance">{tr('Payment in advance')}</option><option value="on_delivery">{tr('Payment on delivery')}</option><option value="credit">{tr('Credit')}</option>
                  </select></label>
                <label className="field"><span><T>Credit days</T></span>
                  <input className="input" type="number" min={0} max={365} name="termsDays" dir="ltr" value={t.days} disabled={t.kind !== 'credit'} onChange={(e) => setT({ ...t, days: e.target.value })} /></label>
              </div>
              <div className="row-2">
                <label className="field"><span><T>Credit limit</T></span><input className="input" name="creditLimit" inputMode="decimal" dir="ltr" value={t.limit} onChange={(e) => setT({ ...t, limit: e.target.value })} /></label>
                <label className="field"><span><T>Currency of the limit</T></span><input className="input" name="creditCurrency" dir="ltr" maxLength={3} value={t.currency} onChange={(e) => setT({ ...t, currency: e.target.value })} /></label>
              </div>
              <label className="field"><span><T>Note</T></span><textarea className="input" name="creditNote" dir="auto" rows={3} value={t.note} onChange={(e) => setT({ ...t, note: e.target.value })} /><span className="hint-text"><T>For you only: never on a quotation or an email.</T></span></label>
              <label className="field" style={{ maxInlineSize: 260 }}><span><T>Review date</T></span><input className="input" type="date" name="creditReviewOn" dir="ltr" value={t.reviewOn} onChange={(e) => setT({ ...t, reviewOn: e.target.value })} /></label>
              <div className="save-row"><button type="submit" className="button primary" data-testid="terms-save"><T>Save payment terms</T></button><Result r={tMsg} /></div>
            </form>
          ) : (
            <dl className="facts" data-testid="terms-read">
              <div><dt><T>Terms</T></dt><dd data-testid="terms-kind">{kindWord(pt.kind)}</dd></div>
              {pt.kind === 'credit' && pt.days != null && <div><dt><T>Credit days</T></dt><dd><Latin>{pt.days}</Latin></dd></div>}
              {pt.creditLimit != null && <div><dt><T>Credit limit</T></dt><dd><Latin>{`${pt.creditCurrency ?? ''} ${pt.creditLimit.toLocaleString('en-US')}`}</Latin></dd></div>}
              {pt.note && <div><dt><T>Note</T></dt><dd dir="auto">{pt.note}</dd></div>}
              {pt.reviewOn && <div><dt><T>Review date</T></dt><dd><Latin>{pt.reviewOn}</Latin></dd></div>}
            </dl>
          )}
        </Card>
      )}

      <Card as="section" className="section-card" aria-labelledby="cc-h">
        <h2 id="cc-h"><T>Contacts</T></h2>
        {customer.contacts.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No contacts yet.</T></p> : (
          <ul className="plain-list" data-testid="contacts">{customer.contacts.map((p) => <li key={p.id}><b dir="auto">{p.name}</b> {p.email && <Latin>{p.email}</Latin>} {p.phone && <span dir="ltr" className="muted">{p.phone}</span>}</li>)}</ul>
        )}
        {canEdit && <form className="inline-form" onSubmit={addContact} noValidate data-testid="contact-add">
          <label className="field"><span><T>Contact name</T></span><input className="input" name="contactName" dir="auto" value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} /></label>
          <label className="field"><span><T>Email</T></span><input className="input" type="email" name="contactEmail" dir="ltr" value={c.email} onChange={(e) => setC({ ...c, email: e.target.value })} /></label>
          <label className="field"><span><T>Phone</T></span><input className="input" name="contactPhone" dir="ltr" value={c.phone} onChange={(e) => setC({ ...c, phone: e.target.value })} /></label>
          <button type="submit" className="button"><Icon name="plus" /><T>Add contact</T></button>
        </form>}
        <Result r={cMsg} />
      </Card>
    </div>
  );
}
