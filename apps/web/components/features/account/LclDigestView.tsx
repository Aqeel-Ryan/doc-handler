'use client';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { PendingChoice } from '@/lib/choices';
import type { LclDigestData } from '@/lib/lcl-digest';
import { formatWhen } from '@/lib/rfq';
import { Icon } from '@/components/ui';
import { T, useLang, useTr, useZone } from '@/components/T';
import { AddressForm } from '@/components/features/choices/LclDigestAsk';

/**
 * The weekly LCL list (decision 50), the person's own page. The switch (their ask-once answer, off until they answer), the address it goes to, and the lists MARSA prepared. MARSA only prepares the text:
 * While Aqeel is on, the answer is changed by asking Aqeel (decisions 39 and 51), so the page shows it and does not offer the switch. "Open as a draft in my mailbox" puts it in the Drafts of the person's OWN mailbox, and they read it and send it themselves.
 */
export function LclDigestView({ initial, choice, aqeelOn }: { initial: LclDigestData; choice: PendingChoice | null; aqeelOn: boolean }) {
  const lang = useLang();
  const tr = useTr();
  const zone = useZone();
  const [d, setD] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const w = (t: { en: string; ar: string }) => (lang === 'ar' ? t.ar : t.en);
  const q = choice;
  async function pick(value: string) {
    setMsg(null);
    const was = d.on;
    setD((x) => ({ ...x, on: value === 'on', answered: true }));   // shown at once; put back if the server refuses
    const r = await apiFetch('/me/choices/change', json('POST', { key: 'lcl_digest', value })).catch(() => null);
    if (!r || !r.ok) { setD((x) => ({ ...x, on: was })); return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') }); }
    setMsg({ ok: true, text: tr('Saved') });
  }
  async function toDraft(digest: LclDigestData['digests'][number]) {
    if (!d.mailboxId) return setMsg({ ok: false, text: tr('Connect your own mailbox and allow managing mail first.') });
    setBusy(digest.id); setMsg(null);
    const made = await apiFetch(`/inbox/${encodeURIComponent(d.mailboxId)}/drafts`, json('POST', { kind: 'new' })).catch(() => null);
    if (!made || !made.ok) { setBusy(null); return setMsg({ ok: false, text: made ? await errorText(made) : tr('The service is not answering. Try again in a moment.') }); }
    const id = ((await made.json()) as { draft: { id: string } }).draft.id;
    const saved = await apiFetch(`/inbox/${encodeURIComponent(d.mailboxId)}/drafts/${encodeURIComponent(id)}`, json('PUT', { to: [digest.to], subject: digest.subject, text: digest.body })).catch(() => null);
    setBusy(null);
    if (!saved || !saved.ok) return setMsg({ ok: false, text: saved ? await errorText(saved) : tr('The service is not answering. Try again in a moment.') });
    setMsg({ ok: true, text: tr('The draft is in the Drafts of your mailbox. Open your inbox, read it and send it yourself.') });
  }
  return (
    <div className="stack" data-testid="lcl-digest-page">
      {!d.answered && <p className="muted" data-testid="lcl-digest-not-asked"><T>You are asked about this the first time you make a quotation for an LCL RFQ.</T></p>}
      {q && d.answered && aqeelOn && (
        <div className="stack" style={{ gap: 4 }} data-testid="lcl-digest-aqeel-note">
          <b dir="auto">{w(q.question)}</b>
          <span dir="auto">{w(q.options.find((o) => o.value === (d.on ? 'on' : 'off'))!.label)}</span>
          <span className="small muted"><T>To change this answer, ask Aqeel.</T></span>
        </div>
      )}
      {q && d.answered && !aqeelOn && (
        <fieldset className="stack" style={{ border: 0, padding: 0, gap: 8 }} data-testid="lcl-digest-switch">
          <legend><b dir="auto">{w(q.question)}</b></legend>
          {q.options.map((o) => (
            <label key={o.value} className="choice-row">
              <input type="radio" name="lcl-digest" checked={(d.on ? 'on' : 'off') === o.value} onChange={() => void pick(o.value)} data-testid={`lcl-digest-${o.value}`} />
              <span><b dir="auto">{w(o.label)}</b><br /><span className="small muted" dir="auto">{w(o.line)}</span></span>
            </label>
          ))}
        </fieldset>
      )}
      {d.on && <AddressForm initial={d.address ?? ''} onSaved={(a) => setD((x) => ({ ...x, address: a }))} />}
      {d.address && d.addressStale && <p className="notice" role="alert" data-testid="lcl-digest-stale"><T>This address is no longer inside the company. Set it again: nothing is prepared for it and no list is opened until you do.</T></p>}
      {d.on && !d.address && <p className="notice info" role="status"><T>Give an address above: nothing is prepared until there is one.</T></p>}
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'} data-testid="lcl-digest-msg"><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
      <h2 style={{ margin: 0 }}><T>Your weekly lists</T></h2>
      {d.digests.length === 0 ? <p className="muted" data-testid="lcl-digest-none"><T>No list has been prepared yet. One is prepared after a week in which you quoted or won an LCL RFQ.</T></p> : (
        <ul className="stack plain-list">
          {d.digests.map((g) => (
            <li key={g.id} className="card stack" style={{ gap: 6 }} data-testid="lcl-digest-item">
              <b dir="auto">{g.subject}</b>
              <span className="muted small"><T vars={{ n: g.rfqCount }}>{'RFQs in this list: {n}'}</T> · {formatWhen(g.createdAt, lang, zone)} · <span dir="ltr">{g.to}</span></span>
              <pre dir="auto" style={{ margin: 0, whiteSpace: 'pre-wrap' }} data-testid="lcl-digest-text">{g.body}</pre>
              <div><button type="button" className="button" disabled={busy === g.id || g.stale === true} onClick={() => void toDraft(g)} data-testid="lcl-digest-draft"><Icon name="edit" size={16} /><T>Open as a draft in my mailbox</T></button></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
