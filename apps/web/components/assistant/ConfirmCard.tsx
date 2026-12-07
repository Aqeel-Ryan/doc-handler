'use client';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import type { CardEntry } from '@/lib/aqeel';
import { safeFrom } from '@/lib/words';
import { paneHref, paneLink } from '@/lib/pane';
import { uiText } from '@/lib/tr';
import { T, TD, useTrD } from '@/components/T';
import { useAqeel } from './Assistant';

const BUTTON = { send: uiText('Send'), claim: uiText('Claim it'), pass_on: uiText('Pass it on'), extend: uiText('Give more time'), outcome: uiText('Record it'), create_rfq: uiText('Create this RFQ') };
const STATE: Record<string, string> = {
  used: uiText('Already used.'), confirmed: uiText('Done.'), refused: uiText('Nothing was done: it was refused.'), expired: uiText('This card expired.'),
  superseded: uiText('This changed. This card can no longer be used.'), dismissed: uiText('Dismissed.'),
};
const FIELD: Record<string, string> = {
  mode: uiText('Mode'), originText: uiText('Origin'), originLocode: uiText('Origin code'), destText: uiText('Destination'), destLocode: uiText('Destination code'), containerType: uiText('Container type'), count: uiText('Count'),
  goods: uiText('Goods'), weightKg: uiText('Weight (kg)'), volumeCbm: uiText('Volume (CBM)'), pieces: uiText('Pieces'), dangerousGoods: uiText('Dangerous goods'), reefer: uiText('Reefer'), outOfGauge: uiText('Out of gauge'),
  incoterm: uiText('Incoterm'), readyDate: uiText('Ready date'), neededBy: uiText('Needed by'), transshipmentPref: uiText('Transshipment'), viaHub: uiText('Via hub'), name: uiText('Customer'), email: uiText('Email'), contactName: uiText('Contact'),
};

/** Every value a New-RFQ card will create, flattened: nothing in the body is left unshown. */
export function bodyFacts(body: Record<string, unknown>): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  (function walk(value: unknown, key: string) {
    if (value === null || value === undefined || value === '' || key === 'source') return;
    if (Array.isArray(value)) { if (value.length) out.push([key, value.map((v) => (v && typeof v === 'object' ? Object.entries(v).filter(([, x]) => x !== null && x !== '').map(([k, x]) => `${k}: ${String(x)}`).join(', ') : String(v))).join('; ')]); return; }
    if (typeof value === 'object') { for (const [k, v] of Object.entries(value as Record<string, unknown>)) walk(v, k); return; }
    out.push([key, String(value)]);
  })(body, '');
  return out;
}

/** A confirm card (AQEEL.md F): every fact and the whole message are shown; the button exists only while the server gives a route, and calls exactly that route. */
export function ConfirmCard({ entry, onFollow }: { entry: CardEntry; onFollow: () => void }) {
  const a = useAqeel();
  const trd = useTrD();
  const box = useRef<HTMLDivElement>(null);
  const { view } = entry;
  // The card itself takes the focus, not its button: a second Enter after asking must never send anything.
  useEffect(() => { if (entry.fresh) box.current?.focus(); }, [entry.fresh, view.id]);
  const expired = view.state === 'pending' && Date.parse(view.expiresAt) <= Date.now();
  const state = expired ? 'expired' : view.state;
  const route = state === 'pending' ? view.route : null;
  const again = ['expired', 'refused', 'superseded'].includes(state) && view.action !== 'create_rfq';
  const created = view.action === 'create_rfq' && entry.body ? bodyFacts(entry.body) : [];
  const send = view.send;
  return (
    <div ref={box} tabIndex={-1} className="assist-card" data-testid="assistant-card" data-action={view.action} data-state={state} role="group" aria-label={view.title}>
      <b>{view.title}</b>
      <dl>
        {view.rfq && <div><dt><T>RFQ</T></dt><dd><Link href={paneHref(view.rfq.id)} dir="ltr" onClick={onFollow}>{view.rfq.reference}</Link></dd></div>}
        {view.rfq?.customer && <div><dt><T>Customer</T></dt><dd dir="auto">{view.rfq.customer}</dd></div>}
        {view.facts.map((f) => <div key={f.label}><dt>{f.label}</dt><dd dir="auto">{f.value}</dd></div>)}
        {created.map(([k, v], i) => <div key={`${k}${i}`}><dt>{FIELD[k] ? <TD>{FIELD[k]!}</TD> : k}</dt><dd dir="auto">{v === 'true' ? trd(uiText('Yes')) : v === 'false' ? trd(uiText('No')) : v}</dd></div>)}
        {send && (
          <>
            <div><dt><T>From mailbox</T></dt><dd dir="ltr">{send.mailbox ?? '-'}</dd></div>
            <div><dt><T>To</T></dt><dd dir="ltr">{send.to.join(', ') || '-'}</dd></div>
            <div><dt><T>Cc</T></dt><dd dir="ltr">{send.cc.join(', ') || '-'}</dd></div>
            <div><dt><T>Subject</T></dt><dd dir="auto">{send.subject}</dd></div>
            <div><dt><T>Attachments</T></dt><dd dir="auto">{send.attachments.join(', ') || '-'}</dd></div>
          </>
        )}
      </dl>
      {send && <pre className="assist-body" dir="auto" tabIndex={0} data-testid="card-body">{send.body}</pre>}
      {entry.note && <p className="form-error" role="alert" data-testid="card-note">{entry.note}</p>}
      {view.disabledReason && state === 'pending' && <p className="small">{view.disabledReason}</p>}
      {state !== 'pending' && <p className="small" role="status" data-testid="card-state"><TD>{STATE[state] ?? state}</TD></p>}
      {state === 'pending' && !view.route && !view.disabledReason && view.action === 'create_rfq' && <p className="small"><T>The pasted text is not kept. Paste it again to create the RFQ.</T></p>}
      <div className="assist-actions">
        {route && <button type="button" className="button primary small" disabled={entry.busy} data-testid="card-confirm" onKeyDown={(e) => { if (e.repeat) e.preventDefault(); }} onClick={() => void a.confirm(entry)}><TD>{BUTTON[view.action]}</TD></button>}
        {again && <button type="button" className="button small" disabled={entry.busy} data-testid="card-again" onClick={() => void a.showAgain(entry)}><T>Show again</T></button>}
        {send && state === 'pending' && <Link href={safeFrom(paneLink(send.editHref))} className="button small" onClick={onFollow}><T>Open the draft to edit</T></Link>}
        {entry.createdHref && <Link href={entry.createdHref} className="button small" data-testid="card-created" onClick={onFollow}><T>Open the RFQ</T></Link>}
        {state === 'pending' && <button type="button" className="button small" disabled={entry.busy} data-testid="card-dismiss" onClick={() => void a.dismiss(entry)}><T>Dismiss</T></button>}
      </div>
    </div>
  );
}
