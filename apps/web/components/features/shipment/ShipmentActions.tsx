'use client';
import { apiFetch } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fmtInZone } from '@/lib/format';
import { fill, type Dict } from '@/lib/i18n';
import { withMsg } from '@/lib/flash';
import type { ShipmentFile } from '@/lib/types';
import { ShipmentFields, payloadOf, problemsIn, valuesOf, type ShipmentValues } from './ShipmentFields';
import { ShipmentMenu, type MenuCan } from './ShipmentMenu';
import { T, useTr } from '@/components/T';

type S = ShipmentFile['shipment'] & { archived_at?: string | null };

/** One ⋯ menu (Edit details, Archive, Restore, Delete); Edit opens every value in place with Save and Cancel. */
export function ShipmentActions({ s, documents, canEdit, can, d }: { s: S; documents: number; canEdit: boolean; can: MenuCan; d: Dict }) {
  const tr = useTr();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<ShipmentValues>(valuesOf(s));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const p = problemsIn(form);
    if (p) return setErr(p);
    setBusy(true);
    setErr(null);
    const r = await apiFetch(`/shipments/${s.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payloadOf(form)) });
    setBusy(false);
    if (!r.ok) return setErr((await r.json().catch(() => null))?.message ?? `Something went wrong (${r.status}).`);
    setEditing(false);
    router.replace(withMsg(`/shipments/${s.id}`, 'Changes saved.'));
    router.refresh();
  }

  return (
    <div className="sactions">
      {s.archived_at && <span className="pill">{fill(d.archivedOn, { at: fmtInZone(s.archived_at) })}</span>}
      {!editing && <ShipmentMenu s={{ id: s.id, reference: s.reference, archived: !!s.archived_at, documents }} can={can} after="stay" label=""
        onEdit={canEdit ? () => { setForm(valuesOf(s)); setEditing(true); } : undefined} />}
      {editing && (
        <form className="form-stack" style={{ inlineSize: '100%', maxInlineSize: 720 }} noValidate onSubmit={save}>
          <ShipmentFields v={form} onChange={setForm} autoFocus />
          {err && <span className="form-error" role="alert">{err}</span>}
          <div className="actions">
            <button className="button primary" type="submit" disabled={busy}>{busy ? tr('Saving…') : tr('Save')}</button>
            <button className="button" type="button" disabled={busy} onClick={() => { setEditing(false); setErr(null); }}><T>Cancel</T></button>
          </div>
        </form>
      )}
    </div>
  );
}
