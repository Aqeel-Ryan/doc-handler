'use client';
import Link from 'next/link';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Customer, CustomerAddress } from '@/lib/types';
import type { CheckAnswers, Refusal as RefusalState } from '@/lib/check';
import { readinessLine } from '@/lib/readiness-text';
import { Refusal } from './Refusal';
import { Icon, Latin } from '@/components/ui';
import { T, TD, useLang, useTr } from '@/components/T';
import { ADDRESS_SOURCE_WORDS, NAME_SOURCE_WORDS, READINESS_WORDS } from '@/lib/rfq';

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

/**
 * "Pick the customer" or "Pick the contact": the RFQ is held until a person says who it is for. On "Check the request" this only SETS the answer (nothing is posted here): the customer chosen from the list, and the contact.
 */
export function CustomerPick({ need, customer, value, onChange, refusal }: { need: 'customer' | 'contact'; customer: { id: string; name: string } | null; value: CheckAnswers['customer']; onChange: (v: CheckAnswers['customer']) => void; refusal: RefusalState | null }) {
  const tr = useTr();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Customer[]>([]);
  const chosen = value.chosen;
  useEffect(() => {
    if (need !== 'contact' || !customer) return;
    void apiFetch(`/customers/${encodeURIComponent(customer.id)}`).then(async (r) => { if (r.ok) onChange({ chosen: (await r.json()) as Customer, contactId: '' }); }).catch(() => undefined);
  }, [need, customer?.id]);
  async function search(term: string) {
    setQ(term);
    if (term.trim().length < 2) return setFound([]);
    const r = await apiFetch(`/customers?q=${encodeURIComponent(term.trim())}`).catch(() => null);
    if (r && r.ok) setFound((await r.json()) as Customer[]);
  }
  return (
    <div className="notice" data-testid="customer-pick" role="status">
      <p style={{ margin: '0 0 10px', display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="alert" /><b>{need === 'customer' ? <T>Pick the customer. The draft waits until you do.</T> : <T>Pick the contact. The draft waits until you do.</T>}</b></p>
      {need === 'customer' && !chosen && (
        <div className="stack">
          <label className="field"><span><T>Search customers</T></span><input className="input" name="pickSearch" dir="auto" value={q} onChange={(e) => void search(e.target.value)} /></label>
          <ul className="pick-list">{found.map((c) => <li key={c.id}><button type="button" className="button" onClick={() => onChange({ chosen: c, contactId: '' })}><Latin>{c.name}</Latin></button></li>)}</ul>
        </div>
      )}
      {chosen && (
        <div className="stack">
          <p style={{ margin: 0 }}><b><Latin>{chosen.name}</Latin></b>{need === 'customer' && <> <button type="button" className="button small" onClick={() => onChange({ chosen: null, contactId: '' })}><T>Choose another</T></button></>}</p>
          <label className="field"><span><T>Contact</T></span>
            <select className="input" name="pickContact" value={value.contactId} onChange={(e) => onChange({ chosen, contactId: e.target.value })}>
              <option value="">{tr('No contact chosen')}</option>
              {chosen.contacts.map((c) => <option key={c.id} value={c.id}>{c.name}{c.email ? ` (${c.email})` : ''}</option>)}
            </select>
          </label>
        </div>
      )}
      <Refusal answer="customer" refusal={refusal} />
    </div>
  );
}

/**
 * The customer's name was made from a mail and is "not confirmed". The person confirms the existing name or saves a correction. A quotation cannot be drafted until it is answered.
 */
export function NameConfirm({ name, source, canEdit, value, onChange, refusal, busy, onConfirm, onSave }: { name: string; source: string | null | undefined; canEdit: boolean; value: CheckAnswers['name']; onChange: (v: CheckAnswers['name']) => void; refusal: RefusalState | null; busy: boolean; onConfirm: () => void; onSave: () => void }) {
  const how = source ? NAME_SOURCE_WORDS[source] : undefined;
  return (
    <div className="notice" data-testid="name-confirm" role="status">
      <p style={{ margin: '0 0 8px', display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="alert" />
        <span><b><T>Customer name not confirmed:</T></b> <Latin>{name}</Latin>{how ? <> (<TD>{how}</TD>)</> : null}. <T>Partner requests can go ahead. A quotation cannot be drafted until you confirm the name.</T></span></p>
      {canEdit && (
        <div className="stack" style={{ gap: 6 }}>
          <label className="check-row"><input type="radio" name="customerNameAnswer" data-testid="name-ok" checked={value.mode === 'ok'} disabled={busy} onChange={onConfirm} /><span><T>This name is right</T></span></label>
          <label className="check-row"><input type="radio" name="customerNameAnswer" data-testid="name-edit" checked={value.mode === 'edit'} disabled={busy} onChange={() => onChange({ ...value, mode: 'edit' })} /><span><T>Correct it</T></span></label>
          {value.mode === 'edit' && (
            <>
            <label className="field" style={{ margin: 0 }}><span className="visually-hidden"><T>Customer name</T></span><input className="input" name="customerName" dir="auto" data-testid="name-input" value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} /></label>
            <div><button type="button" className="button small" data-testid="name-save" disabled={busy || !value.text.trim()} onClick={onSave}><T>Save</T></button></div>
            </>
          )}
        </div>
      )}
      <Refusal answer="name" refusal={refusal} />
    </div>
  );
}

/**
 * "Address not confirmed": the customer's address did not come from a verified sender, so a quotation or questions cannot be sent to it until a person confirms it (a tick here, posted with the one button, recorded).
 * And "address mentioned in the text, not used": the addresses written inside an instruction ("send ... to", "cc", "أرسل"), never taken as the customer's.
 */
export function AddressConfirm({ view, canEdit, value, onChange, refusal }: { view: CustomerAddress; canEdit: boolean; value: boolean; onChange: (v: boolean) => void; refusal: RefusalState | null }) {
  const how = view.source ? ADDRESS_SOURCE_WORDS[view.source] : undefined;
  const unconfirmed = !!view.address && !view.confirmed;
  if (!unconfirmed && !view.mentioned.length) return null;
  return (
    <div className="notice" data-testid="address-confirm" role="status">
      {unconfirmed && (
        <>
          <p style={{ margin: '0 0 8px', display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="alert" />
            <span><b><T>Address not confirmed:</T></b> <Latin>{view.address}</Latin>{how ? <> (<TD>{how}</TD>)</> : null}. <T>A quotation or questions cannot be sent to it until you confirm it.</T></span></p>
          {canEdit && <label className="check-row"><input type="checkbox" name="customerAddressRight" data-testid="address-ok" checked={value} onChange={(e) => onChange(e.target.checked)} /><span><T>This address is right</T></span></label>}
        </>
      )}
      {view.mentioned.length > 0 && (
        <div data-testid="address-mentioned" style={{ marginTop: unconfirmed ? 8 : 0 }}>
          <span className="muted"><T>Address mentioned in the text, not used:</T></span>{' '}
          {view.mentioned.map((a, i) => <span key={a}>{i ? ', ' : ''}<Latin>{a}</Latin></span>)}
        </div>
      )}
      <Refusal answer="address" refusal={refusal} />
    </div>
  );
}

/**
 * What is still missing before partner requests can start, by field; and, for a possible duplicate, the one decision a person can make here: a note on why it is not one (typing it is the answer; the hold is released
 * when the one button is pressed). `link` says where the places and the equipment are fixed.
 */
export function Readiness({ missing, canEdit, note, onNote, refusal, fixHref, onFix }: { missing: Array<{ field: string; text: string }>; canEdit: boolean; note: string; onNote: (v: string) => void; refusal: RefusalState | null; fixHref?: string; onFix?: () => void }) {
  const tr = useTr();
  const lang = useLang();
  return (
    <div className="notice" data-testid="readiness" role="status">
      <p style={{ margin: '0 0 6px', display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="alert" /><b><T>Partner requests cannot start yet. Still missing:</T></b></p>
      <ul style={{ margin: '0 0 8px', paddingInlineStart: 22 }}>
        {missing.map((m) => <li key={m.field} data-field={m.field}>{READINESS_WORDS[m.field] ? <TD>{READINESS_WORDS[m.field]!}</TD> : readinessLine(m, lang)}</li>)}
      </ul>
      {fixHref && missing.some((m) => !['duplicate', 'customer', 'image_unconfirmed', 'customer_name', 'cargo_dangerous_goods', 'cargo_reefer'].includes(m.field)) && <p style={{ margin: '0 0 8px' }}><Link href={fixHref} onClick={onFix} className="task-link" data-testid="fix-on-rfq"><T>Fix it under Edit details</T></Link></p>}
      {canEdit && missing.some((m) => m.field === 'duplicate') && (
        <div className="stack" style={{ gap: 6 }}>
          <label className="field" style={{ margin: 0 }}><span><T>Why it is not a duplicate (this releases the hold)</T></span><input className="input" name="releaseNote" dir="auto" placeholder={tr('Why it is not a duplicate')} value={note} onChange={(e) => onNote(e.target.value)} /></label>
          <Refusal answer="release" refusal={refusal} />
        </div>
      )}
    </div>
  );
}
