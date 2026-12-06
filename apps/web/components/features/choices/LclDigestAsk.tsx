'use client';
import { useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { PendingAnswer, PendingChoice } from '@/lib/choices';
import type { LclDigestData } from '@/lib/lcl-digest';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { AskOnce } from '@/components/features/choices/AskOnce';

/**
 * THE LCL DIGEST QUESTION (decisions 50 and 51), asked ONCE, the first time this person has made a quotation on an LCL lane (the server lists it as pending only then). One question, its options and one line on what each does;
 * when the answer is "yes", the same flow asks for the one address inside the company the weekly list goes to. Another person's answer never shows here and never changes anything for this person.
 */
export function LclDigestAsk() {
  const [asking, setAsking] = useState<PendingChoice[] | null>(null);
  const [needAddress, setNeedAddress] = useState(false);
  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await apiFetch('/me/choices/pending?keys=lcl_digest').catch(() => null);
      if (live && r?.ok) { const p = (await r.json()) as PendingAnswer; if (p.choices.length) setAsking(p.choices); }
    })();
    return () => { live = false; };
  }, []);
  async function answered() {
    setAsking(null);
    const r = await apiFetch('/me/lcl-digest').catch(() => null);
    if (r?.ok) { const d = (await r.json()) as LclDigestData; if (d.on && !d.address) setNeedAddress(true); }
  }
  if (!asking && !needAddress) return null;
  return (
    <div className="stack" data-testid="lcl-digest-ask">
      {asking && <AskOnce inline choices={asking} onDone={() => void answered()} />}
      {needAddress && <section className="note-box stack" style={{ gap: 8 }}><AddressForm onSaved={() => undefined} />   {/* stays on screen with its "Saved" line: the question is not asked again after a reload */}</section>}
    </div>
  );
}

/** The one address the weekly list goes to: a colleague inside the company (the server refuses anything else). */
export function AddressForm({ initial = '', onSaved }: { initial?: string; onSaved: (address: string) => void }) {
  const tr = useTr();
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save() {
    setBusy(true); setMsg(null);
    const r = await apiFetch('/me/lcl-digest/address', json('PUT', { address: value.trim() })).catch(() => null);
    setBusy(false);
    if (!r) return setMsg({ ok: false, text: tr('The service is not answering. Try again in a moment.') });
    if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
    setMsg({ ok: true, text: tr('Saved') }); onSaved(value.trim().toLowerCase());
  }
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="lcl-digest-address">
      <label className="field" style={{ maxInlineSize: 380 }}><span><T>Who should the weekly list go to? A colleague's address inside the company.</T></span>
        <input className="input" name="lclDigestTo" type="email" dir="ltr" value={value} onChange={(e) => setValue(e.target.value)} data-testid="lcl-digest-to" autoComplete="off" /></label>
      <div className="row-wrap">
        <button type="button" className="button primary" disabled={busy || !value.trim()} onClick={() => void save()} data-testid="lcl-digest-address-save"><Icon name="check" size={16} /><T>Save the address</T></button>
      </div>
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} style={{ margin: 0 }} role={msg.ok ? 'status' : 'alert'}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
    </div>
  );
}
