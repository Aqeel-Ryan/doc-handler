'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Customer } from '@/lib/types';
import { Icon, Latin } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';
import { reviewAction } from '@/lib/review';
import { ADDRESS_SOURCE_WORDS, NAME_SOURCE_WORDS, READINESS_WORDS } from '@/lib/rfq';
import type { CustomerAddress } from '@/lib/types';

export interface Person { id: string; name: string }

/** Claim (unassigned) and Pass on (your own RFQ, to another coordinator). Nobody reassigns: an RFQ goes back to unassigned only when its holder is deactivated. A claim lost to someone else says so plainly. */
export function AssigneeControls({ rfqId, assignee, canClaim, canPassOn, people }: { rfqId: string; assignee: Person | null; canClaim: boolean; canPassOn: boolean; people: Person[] }) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState<null | 'pass-on'>(null);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const post = async (path: string, body?: unknown) => {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/${path}`, json('POST', body)).catch(() => null);
    setBusy(false);
    if (r && r.status === 409) { setErr(tr('Someone else claimed that RFQ a moment ago. It is theirs now.')); router.refresh(); return false; }
    if (!r || !r.ok) { setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.')); return false; }
    setOpen(null); setTo(''); router.refresh();
    return true;
  };
  const others = people.filter((p) => p.id !== assignee?.id);
  return (
    <div className="assignee" data-testid="assignee">
      <span className="field-label"><T>Assigned to</T></span>
      {assignee ? <b dir="auto" data-testid="assignee-name">{assignee.name}</b> : <span className="muted" data-testid="assignee-name"><T>Nobody yet</T></span>}
      <div className="row-wrap">
        {canClaim && <button type="button" className="button primary" disabled={busy} data-testid="claim" onClick={() => void post('claim')}><Icon name="check" /><T>Claim</T></button>}
        {canPassOn && <button type="button" className="button" aria-expanded={open === 'pass-on'} data-testid="pass-on" onClick={() => setOpen(open === 'pass-on' ? null : 'pass-on')}><Icon name="users" /><T>Pass on</T></button>}
      </div>
      {open && (
        <div className="inline-form" data-testid="assign-panel">
          <label className="field"><span><T>Pass it on to</T></span>
            <select className="input" name="toUserId" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">{tr('Choose a person')}</option>
              {others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <button type="button" className="button primary" disabled={busy || !to} onClick={() => void post(open, { toUserId: to })}><T>Confirm</T></button>
        </div>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}

/** "Pick the customer" or "Pick the contact": the RFQ is held until a person says who it is for. */
export function CustomerPick({ rfqId, need, customer }: { rfqId: string; need: 'customer' | 'contact'; customer: { id: string; name: string } | null }) {
  const tr = useTr();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Customer[]>([]);
  const [chosen, setChosen] = useState<Customer | null>(null);
  const [contactId, setContactId] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (need !== 'contact' || !customer) return;
    void apiFetch(`/customers/${encodeURIComponent(customer.id)}`).then(async (r) => { if (r.ok) setChosen((await r.json()) as Customer); }).catch(() => undefined);
  }, [need, customer]);
  async function search(term: string) {
    setQ(term);
    if (term.trim().length < 2) return setFound([]);
    const r = await apiFetch(`/customers?q=${encodeURIComponent(term.trim())}`).catch(() => null);
    if (r && r.ok) setFound((await r.json()) as Customer[]);
  }
  async function save() {
    if (!chosen) return;
    setBusy(true); setErr(null);
    const r = await reviewAction({ kind: 'confirm', screen: 'check_request', field: need === 'customer' ? 'customer' : 'customer_contact', shown: customer?.name ?? null, confirmed: { customer: chosen.name, contactId: contactId || null }, shownFrom: 'the customer list', act: () => apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/customer`, json('POST', { customerId: chosen.id, ...(contactId ? { contactId } : {}) })).catch(() => null) });
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    router.refresh();
  }
  return (
    <div className="notice" data-testid="customer-pick" role="status">
      <p style={{ margin: '0 0 10px', display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="alert" /><b>{need === 'customer' ? <T>Pick the customer. The draft waits until you do.</T> : <T>Pick the contact. The draft waits until you do.</T>}</b></p>
      {need === 'customer' && !chosen && (
        <div className="stack">
          <label className="field"><span><T>Search customers</T></span><input className="input" name="pickSearch" dir="auto" value={q} onChange={(e) => void search(e.target.value)} /></label>
          <ul className="pick-list">{found.map((c) => <li key={c.id}><button type="button" className="button" onClick={() => setChosen(c)}><Latin>{c.name}</Latin></button></li>)}</ul>
        </div>
      )}
      {chosen && (
        <div className="stack">
          <p style={{ margin: 0 }}><b><Latin>{chosen.name}</Latin></b></p>
          <label className="field"><span><T>Contact</T></span>
            <select className="input" name="pickContact" value={contactId} onChange={(e) => setContactId(e.target.value)}>
              <option value="">{tr('No contact chosen')}</option>
              {chosen.contacts.map((c) => <option key={c.id} value={c.id}>{c.name}{c.email ? ` (${c.email})` : ''}</option>)}
            </select>
          </label>
          <div><button type="button" className="button primary" disabled={busy || (need === 'contact' && !contactId)} onClick={() => void save()}><T>Use this customer</T></button></div>
        </div>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: '8px 0 0' }}>{err}</p>}
    </div>
  );
}


/** The customer's name was made from a mail and is "not confirmed". Sourcing goes on; a quotation cannot be drafted until a person confirms it (one click) or corrects it. */
export function NameConfirm({ rfqId, name, source, canEdit }: { rfqId: string; name: string; source: string | null | undefined; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [value, setValue] = useState(name);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function confirm(body: Record<string, unknown>) {
    setBusy(true); setErr(null);
    const r = await reviewAction({ kind: body.name ? 'correct' : 'confirm', screen: 'check_request', field: 'customer_name', shown: name, confirmed: (body.name as string | undefined) ?? name, shownFrom: source ?? null, act: () => apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/customer-name`, json('POST', body)).catch(() => null) });
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    router.refresh();
  }
  const how = source ? NAME_SOURCE_WORDS[source] : undefined;
  return (
    <div className="notice" data-testid="name-confirm" role="status">
      <p style={{ margin: '0 0 8px', display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="alert" />
        <span><b><T>Customer name not confirmed:</T></b> <Latin>{name}</Latin>{how ? <> (<TD>{how}</TD>)</> : null}. <T>Partner requests can go ahead. A quotation cannot be drafted until you confirm the name.</T></span></p>
      {canEdit && !edit && (
        <div className="row-wrap">
          <button type="button" className="button primary" data-testid="name-ok" disabled={busy} onClick={() => void confirm({})}><T>This name is right</T></button>
          <button type="button" className="button" data-testid="name-edit" onClick={() => setEdit(true)}><T>Correct it</T></button>
        </div>
      )}
      {canEdit && edit && (
        <div className="row-wrap">
          <label className="field" style={{ margin: 0 }}><span className="visually-hidden"><T>Customer name</T></span><input className="input" name="customerName" dir="auto" value={value} onChange={(e) => setValue(e.target.value)} /></label>
          <button type="button" className="button primary" data-testid="name-save" disabled={busy || !value.trim()} onClick={() => void confirm({ name: value.trim() })}><T>Save and confirm</T></button>
        </div>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: '8px 0 0' }}>{err}</p>}
    </div>
  );
}

/**
 * "Address not confirmed": the customer's address did not come from a verified sender, so a quotation or questions cannot be sent to it until a person confirms it (one click, recorded).
 * And "address mentioned in the text, not used": the addresses written inside an instruction ("send ... to", "cc", "أرسل"), never taken as the customer's.
 */
export function AddressConfirm({ rfqId, view, canEdit }: { rfqId: string; view: CustomerAddress; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function confirm() {
    setBusy(true); setErr(null);
    const r = await reviewAction({ kind: 'confirm', screen: 'check_request', field: 'customer_address', shown: view.address, confirmed: view.address, shownFrom: view.source ?? null, act: () => apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/customer-address/confirm`, json('POST')).catch(() => null) });
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    router.refresh();
  }
  const how = view.source ? ADDRESS_SOURCE_WORDS[view.source] : undefined;
  const unconfirmed = !!view.address && !view.confirmed;
  if (!unconfirmed && !view.mentioned.length) return null;
  return (
    <div className="notice" data-testid="address-confirm" role="status">
      {unconfirmed && (
        <>
          <p style={{ margin: '0 0 8px', display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="alert" />
            <span><b><T>Address not confirmed:</T></b> <Latin>{view.address}</Latin>{how ? <> (<TD>{how}</TD>)</> : null}. <T>A quotation or questions cannot be sent to it until you confirm it.</T></span></p>
          {canEdit && <div className="row-wrap"><button type="button" className="button primary" data-testid="address-ok" disabled={busy} onClick={() => void confirm()}><T>This address is right</T></button></div>}
        </>
      )}
      {view.mentioned.length > 0 && (
        <div data-testid="address-mentioned" style={{ marginTop: unconfirmed ? 8 : 0 }}>
          <span className="muted"><T>Address mentioned in the text, not used:</T></span>{' '}
          {view.mentioned.map((a, i) => <span key={a}>{i ? ', ' : ''}<Latin>{a}</Latin></span>)}
        </div>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: '8px 0 0' }}>{err}</p>}
    </div>
  );
}

/** What is still missing before partner requests can start, by field; and, for a possible duplicate, the one decision a person can make here: release the hold with a note. */
export function Readiness({ rfqId, missing, canEdit }: { rfqId: string; missing: Array<{ field: string; text: string }>; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function release() {
    setBusy(true); setErr(null);
    const r = await reviewAction({ kind: 'confirm', screen: 'check_request', field: 'duplicate_hold', shown: 'possible duplicate', confirmed: 'not a duplicate', shownFrom: 'the same customer, route and shipment within 14 days', act: () => apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/release-hold`, json('POST', { note: note.trim() })).catch(() => null) });
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    router.refresh();
  }
  return (
    <div className="notice" data-testid="readiness" role="status">
      <p style={{ margin: '0 0 6px', display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="alert" /><b><T>Partner requests cannot start yet. Still missing:</T></b></p>
      <ul style={{ margin: '0 0 8px', paddingInlineStart: 22 }}>
        {missing.map((m) => <li key={m.field} data-field={m.field}>{READINESS_WORDS[m.field] ? <TD>{READINESS_WORDS[m.field]!}</TD> : m.text}</li>)}
      </ul>
      {canEdit && missing.some((m) => m.field === 'duplicate') && (
        <div className="row-wrap">
          <label className="field" style={{ margin: 0 }}><span className="visually-hidden"><T>Why it is released</T></span><input className="input" name="releaseNote" dir="auto" placeholder={tr('Why it is not a duplicate')} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <button type="button" className="button" data-testid="release-hold" disabled={busy || note.trim().length < 3} onClick={() => void release()}><T>Release the hold</T></button>
        </div>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: '8px 0 0' }}>{err}</p>}
    </div>
  );
}
