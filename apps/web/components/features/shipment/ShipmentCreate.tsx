'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { EMPTY_SHIPMENT, ShipmentFields, ShipmentSummary, payloadOf, problemsIn, valuesOf, type ShipmentValues } from './ShipmentFields';
import { T, useTr } from '@/components/T';

/**
 * New shipment: every field of the shipment record (only the reference is required). After Create the same page
 * shows the shipment; Edit makes every value editable in place, with Save and Cancel.
 */
export function ShipmentCreate() {
  const tr = useTr();
  const router = useRouter();
  const [v, setV] = useState<ShipmentValues>(EMPTY_SHIPMENT);
  const [created, setCreated] = useState<{ id: string; v: ShipmentValues } | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ShipmentValues>(EMPTY_SHIPMENT);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const p = problemsIn(v);
    if (p) return setErr(p);
    setBusy(true);
    setErr(null);
    const r = await apiFetch('/shipments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payloadOf(v)) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    const s = await r.json();
    setCreated({ id: s.id, v: valuesOf(s) });
    setNote('Shipment created.');
    router.refresh();
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const p = problemsIn(draft);
    if (p) return setErr(p);
    setBusy(true);
    setErr(null);
    const r = await apiFetch(`/shipments/${created!.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payloadOf(draft)) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setCreated({ id: created!.id, v: valuesOf(await r.json()) });
    setEditing(false);
    setNote('Changes saved.');
  }

  if (created) {
    return (
      <div className="form-stack">
        {note && <p className="notice ok" role="status" style={{ margin: 0 }}>{note}</p>}
        {editing ? (
          <form className="form-stack" noValidate onSubmit={save}>
            <ShipmentFields v={draft} onChange={setDraft} autoFocus />
            {err && <span className="form-error" role="alert">{err}</span>}
            <div className="actions">
              <button className="button primary" type="submit" disabled={busy}>{busy ? tr('Saving…') : tr('Save')}</button>
              <button className="button" type="button" disabled={busy} onClick={() => { setEditing(false); setErr(null); }}><T>Cancel</T></button>
            </div>
          </form>
        ) : (
          <>
            <ShipmentSummary v={created.v} />
            <div className="actions">
              <button className="button" type="button" onClick={() => { setDraft(created.v); setEditing(true); setNote(null); }}><T>Edit</T></button>
              <Link className="button primary" href={`/shipments/${created.id}`}><T>Add documents</T></Link>
              <button className="button" type="button" onClick={() => { setCreated(null); setV(EMPTY_SHIPMENT); setNote(null); }}><T>Create another</T></button>
            </div>
          </>
        )}
      </div>
    );
  }
  return (
    <form className="form-stack" noValidate onSubmit={create}>
      <ShipmentFields v={v} onChange={(n) => { setV(n); setErr(null); }} autoFocus />
      {err && <span className="form-error" role="alert">{err}</span>}
      <div className="actions">
        <button className="button primary" type="submit" disabled={busy}>{busy ? tr('Creating…') : tr('Create shipment')}</button>
        <Link className="button" href="/shipments"><T>Cancel</T></Link>
      </div>
    </form>
  );
}
