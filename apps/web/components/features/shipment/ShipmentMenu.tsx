'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { withMsg } from '@/lib/flash';
import { Icon } from '@/components/ui';

export interface MenuShipment { id: string; reference: string; archived: boolean; documents?: number }
export interface MenuCan { archive: boolean; del: boolean }

/** "More": Archive, Restore (an archived shipment) and Delete. Used in the shipment header and as a row action on All shipments. */
export function ShipmentMenu({ s, can, after, label = 'More' }: { s: MenuShipment; can: MenuCan; after: 'list' | 'stay'; label?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<'archive' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);

  if (!can.archive && !can.del) return null;

  async function archive(archived: boolean) {
    setBusy(true);
    setErr(null);
    const r = await apiFetch(`/shipments/${s.id}/archive`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ archived }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setDialog(null);
    const said = archived ? `${s.reference} archived.` : `${s.reference} restored.`;
    router.push(withMsg(after === 'stay' ? `/shipments/${s.id}` : '/shipments', said));
    router.refresh();
  }

  return (
    <div className="menu-wrap" ref={wrap}>
      <button className="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="more" />{label}</button>
      {open && (
        <div className="menu-list" role="menu">
          {can.archive && !s.archived && <button role="menuitem" onClick={() => { setOpen(false); setDialog('archive'); }}><Icon name="archive" />Archive</button>}
          {can.archive && s.archived && <button role="menuitem" onClick={() => { setOpen(false); void archive(false); }}><Icon name="undo" />Restore</button>}
          {can.del && <button role="menuitem" className="danger" onClick={() => { setOpen(false); setDialog('delete'); }}><Icon name="trash" />Delete</button>}
        </div>
      )}
      {err && !dialog && <p className="form-error" role="alert" style={{ position: 'absolute', margin: 0 }}>{err}</p>}
      {dialog === 'archive' && (
        <Modal title={`Archive ${s.reference}?`} onClose={() => setDialog(null)} busy={busy}
          foot={<><button className="button" disabled={busy} onClick={() => setDialog(null)}>Cancel</button><button className="button primary" disabled={busy} onClick={() => archive(true)}>{busy ? 'Archiving…' : 'Archive'}</button></>}>
          <p style={{ margin: 0 }}>It leaves every list and Today. Nothing is deleted, and you can restore it from Archived shipments.</p>
          {err && <p className="form-error" role="alert">{err}</p>}
        </Modal>
      )}
      {dialog === 'delete' && <DeleteDialog s={s} after={after} onClose={() => setDialog(null)} />}
    </div>
  );
}

export function Modal({ title, children, foot, onClose, busy }: { title: string; children: React.ReactNode; foot: React.ReactNode; onClose: () => void; busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className="send-dialog" aria-labelledby="modal-title" onCancel={(e) => { if (busy) e.preventDefault(); else onClose(); }} onClose={onClose}>
      <div className="dlg-body"><h2 id="modal-title" className="card-title">{title}</h2>{children}</div>
      <div className="dlg-foot">{foot}</div>
    </dialog>
  );
}

/** Delete: a written reason (at least 10 characters) and the shipment's reference typed back. Anyone who can see the shipment may delete it. */
export function DeleteDialog({ s, after, onClose }: { s: MenuShipment; after: 'list' | 'stay'; onClose: () => void }) {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ok = reason.trim().length >= 10 && typed.trim() === s.reference;

  async function remove() {
    setBusy(true);
    setErr(null);
    const r = await apiFetch(`/shipments/${s.id}/delete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: reason.trim(), reference: typed.trim() }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.push(withMsg('/shipments', `${s.reference} deleted. It stays in Recently deleted for 30 days.`));
    router.refresh();
  }

  return (
    <Modal title={`Delete ${s.reference}?`} onClose={onClose} busy={busy}
      foot={<><button className="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button danger primary" disabled={!ok || busy} onClick={remove}><Icon name="trash" />{busy ? 'Deleting…' : 'Delete shipment'}</button></>}>
      <p style={{ margin: 0 }}>The shipment and its {s.documents ? `${s.documents} document${s.documents === 1 ? '' : 's'}` : 'documents'} disappear from every list. It stays in <b>Recently deleted</b> for 30 days, where you (or someone senior to you) can restore it. After that it is removed for good.</p>
      <p className="notice" style={{ margin: 0 }}>Deleting overrides the retention period. People senior to you are alerted in the app that you deleted it, and why.</p>
      <label className="field"><span>Reason (at least 10 characters)</span>
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} />
        <span className="hint-text">{reason.trim().length} / 10 minimum</span>
      </label>
      <label className="field"><span>Type <b className="mono">{s.reference}</b> to confirm</span>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} className="mono" />
      </label>
      {err && <p className="form-error" role="alert">{err}</p>}
      {after === 'stay' && null}
    </Modal>
  );
}
