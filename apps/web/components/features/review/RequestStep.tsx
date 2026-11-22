'use client';
import { useEffect, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { ROLE_LABEL } from '@/lib/format';
import { Compose, type ComposeData } from '../send/Compose';
import { T, useTr } from '@/components/T';

interface Draft {
  party_role: string; party_name: string | null; finding_ids: string[]; problems: Array<{ id: string; title: string; detail: string }>;
  to: string | null; to_name: string | null; suggestions: Array<{ name: string | null; email: string }>; subject: string; body: string;
}

/**
 * Step 3: ONE message per responsible party listing every problem marked for correction. To is filled from the shipment's people;
 * when the shipment has no contact for that party, pick one (or type an address) and it is saved to the shipment.
 * Send, Edit and Copy are the ones already built: nothing goes out until Send is pressed in the confirmation dialog.
 */
export function RequestStep({ documentId, shipmentId, onDone }: { documentId: string; shipmentId: string; onDone: (r: { sent: number; copied: number; waiting: number }) => void }) {
  const tr = useTr();
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [result, setResult] = useState<Record<string, 'sent' | 'copied' | 'later'>>({});
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    const r = await apiFetch(`/documents/${documentId}/request-drafts`);
    if (!r.ok) return setErr(await errorText(r));
    setDrafts(await r.json());
  }
  useEffect(() => { void load(); }, []);

  if (err) return <p className="form-error" role="alert">{err}</p>;
  if (!drafts) return <p className="secondary" role="status"><T>Preparing the request…</T></p>;
  const done = drafts.length > 0 && drafts.every((d) => result[d.party_role]);
  const count = (k: string) => Object.values(result).filter((x) => x === k).length;
  return (
    <section className="job-panel" aria-labelledby="request-h">
      <h2 id="request-h" className="panel-title"><T>Send request</T>{drafts.length > 1 ? tr('s · {length} parties', { length: drafts.length }) : ''}</h2>
      {drafts.map((d) => (
        <PartyRequest key={d.party_role} d={d} shipmentId={shipmentId} state={result[d.party_role]} onResult={(k) => setResult((r) => ({ ...r, [d.party_role]: k }))} onContact={load} />
      ))}
      <div className="actions">
        <button className="btn primary" onClick={() => onDone({ sent: count('sent'), copied: count('copied'), waiting: drafts.length - Object.keys(result).length })}>
          {done ? tr('Continue') : tr('Continue without sending')}
        </button>
      </div>
      {!done && drafts.length > 0 && <p className="small muted"><T>Whatever you do not send stays marked “ask for correction” and can be sent from the shipment page.</T></p>}
    </section>
  );
}

function PartyRequest({ d, shipmentId, state, onResult, onContact }: { d: Draft; shipmentId: string; state?: string; onResult: (k: 'sent' | 'copied') => void; onContact: () => void }) {
  const tr = useTr();
  const role = (ROLE_LABEL[d.party_role] ?? d.party_role).toLowerCase();
  const [c, setC] = useState<ComposeData | null>(null);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const first = d.finding_ids[0]!;

  useEffect(() => {
    if (!d.to) return;
    (async () => {
      const r = await apiFetch(`/findings/${first}/compose`);
      if (!r.ok) return setErr(await errorText(r));
      const base: ComposeData = await r.json();
      // the combined request replaces the single-problem draft unless the person already saved their own for this problem
      setC({ ...base, to: base.saved ? base.to : [d.to!], to_name: d.to_name, subject: base.saved ? base.subject : d.subject, body: base.saved ? base.body : d.body });
    })();
  }, [d.to, first]);

  async function saveContact(e: string, n: string | null) {
    setErr(null);
    const r = await apiFetch(`/shipments/${shipmentId}/contacts/${d.party_role}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: e, name: n || null }) });
    if (!r.ok) return setErr(await errorText(r));
    onContact();
  }
  async function copy() {
    await navigator.clipboard?.writeText(d.body).catch(() => {});
    for (const id of d.finding_ids) await apiFetch(`/findings/${id}/draft/copy`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: d.body }) });
    onResult('copied');
  }

  return (
    <div className="panel party-request">
      <h3 className="card-title"><T>To the</T> {role}{d.party_name ? ` · ${d.party_name}` : ''}</h3>
      <ul className="problem-list">{d.problems.map((p) => <li key={p.id}><b>{p.title}</b><br /><span className="small secondary">{p.detail}</span></li>)}</ul>
      {state ? <p className="notice ok" role="status">{state === 'sent' ? tr('Sent.') : 'Copied. It shows as waiting on the ' + role + '.'}</p> : !d.to ? (
        <div className="field-group">
          <p className="secondary" style={{ margin: '0 0 6px' }}><T>Who should get this? MARSA does not know the</T> {role} <T>on this shipment yet.</T></p>
          {d.suggestions.length > 0 && (
            <div className="choice-row">{d.suggestions.map((s) => <button key={s.email} type="button" className="button small" onClick={() => saveContact(s.email, s.name)}>{s.name ? `${s.name} · ` : ''}{s.email}</button>)}</div>
          )}
          <div className="inline" style={{ marginBlockStart: 8 }}>
            <input className="input" type="text" placeholder={tr('Name (optional)')} aria-label={tr('{role} name', { role })} value={name} onChange={(e) => setName(e.target.value)} />
            <input className="input" type="email" placeholder={tr('email@company.com')} aria-label={tr('{role} email', { role })} value={email} onChange={(e) => setEmail(e.target.value)} />
            <button type="button" className="btn primary" disabled={!email.trim()} onClick={() => saveContact(email, name)}><T>Save to this shipment</T></button>
          </div>
          <div className="actions" style={{ marginBlockStart: 8 }}><button type="button" className="button" onClick={copy}><T>Copy the message instead</T></button></div>
        </div>
      ) : c ? (
        <>
          <Compose c={c} back={`/shipments/${shipmentId}`} alsoFindingIds={d.finding_ids.slice(1)} embedded={{ onSent: () => onResult('sent') }} />
          <div className="actions"><button type="button" className="button" onClick={copy}><T>Copy</T></button></div>
        </>
      ) : <p className="secondary" role="status"><T>Opening the message…</T></p>}
      {err && <p className="form-error" role="alert">{err}</p>}
    </div>
  );
}
