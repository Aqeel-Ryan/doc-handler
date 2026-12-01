'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch, errorText } from '@/lib/client';
import { withMsg } from '@/lib/flash';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

export interface MenuShipment { id: string; reference: string; archived: boolean; documents?: number }
export interface MenuCan { archive: boolean; del: boolean }

/** "More": Archive, Restore (an archived shipment) and Delete. Used in the shipment header and as a row action on All shipments. */
export function ShipmentMenu({ s, can, after, label = 'More', onEdit }: { s: MenuShipment; can: MenuCan; after: 'list' | 'stay'; label?: string; onEdit?: () => void }) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<'archive' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // The list is portalled to <body> (tables clip overflow), so place it from the button's rect; flip above when short of room below.
  useLayoutEffect(() => {
    if (!open || !btn.current || !list.current) return setPos(null);
    const r = btn.current.getBoundingClientRect();
    const h = list.current.offsetHeight;
    const below = r.bottom + 6;
    setPos({ top: below + h > window.innerHeight && r.top - 6 - h >= 0 ? r.top - 6 - h : below, right: window.innerWidth - r.right });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const inside = (t: Node) => wrap.current?.contains(t) || list.current?.contains(t);
    const close = (e: MouseEvent | KeyboardEvent) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !inside(e.target as Node)) setOpen(false); };
    const dismiss = () => setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [open]);

  if (!can.archive && !can.del && !onEdit) return null;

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
      <button ref={btn} className="button" aria-haspopup="menu" aria-expanded={open} aria-label={label || tr('Shipment actions')} title={label ? undefined : tr('Edit, archive or delete')} onClick={() => { setPos(null); setOpen(!open); }}><Icon name="more" />{label}</button>
      {open && createPortal(
        <div className="menu-list" role="menu" ref={list} style={pos ? { top: pos.top, right: pos.right } : { visibility: 'hidden', top: 0, right: 0 }}>
          {onEdit && <button role="menuitem" onClick={() => { setOpen(false); onEdit(); }}><Icon name="edit" /><T>Edit details</T></button>}
          {can.archive && !s.archived && <button role="menuitem" onClick={() => { setOpen(false); setDialog('archive'); }}><Icon name="archive" /><T>Archive</T></button>}
          {can.archive && s.archived && <button role="menuitem" onClick={() => { setOpen(false); void archive(false); }}><Icon name="undo" /><T>Restore</T></button>}
          {can.del && <button role="menuitem" className="danger" onClick={() => { setOpen(false); setDialog('delete'); }}><Icon name="trash" /><T>Delete</T></button>}
        </div>,
        document.body,
      )}
      {err && !dialog && <p className="form-error" role="alert" style={{ position: 'absolute', margin: 0 }}>{err}</p>}
      {dialog === 'archive' && (
        <Modal title={tr('Archive {reference}?', { reference: s.reference })} onClose={() => setDialog(null)} busy={busy}
          foot={<><button className="button" disabled={busy} onClick={() => setDialog(null)}><T>Cancel</T></button><button className="button primary" disabled={busy} onClick={() => archive(true)}>{busy ? tr('Archiving…') : tr('Archive')}</button></>}>
          <p style={{ margin: 0 }}><T>It leaves every list and Today. Nothing is deleted, and you can restore it from Archived shipments.</T></p>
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
  const tr = useTr();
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
    <Modal title={tr('Delete {reference}?', { reference: s.reference })} onClose={onClose} busy={busy}
      foot={<><button className="button" disabled={busy} onClick={onClose}><T>Cancel</T></button><button className="button danger primary" disabled={!ok || busy} onClick={remove}><Icon name="trash" />{busy ? tr('Deleting…') : tr('Delete shipment')}</button></>}>
      <p style={{ margin: 0 }}><T>The shipment and its</T> {s.documents ? tr('{documents} document{v1}', { documents: s.documents, v1: s.documents === 1 ? '' : 's' }) : tr('documents')} <T>disappear from every list. It stays in</T> <b><T>Recently deleted</T></b> <T>for 30 days, where you (or someone senior to you) can restore it. After that it is removed for good.</T></p>
      <p className="notice" style={{ margin: 0 }}><T>Deleting overrides the retention period. People senior to you are alerted in the app that you deleted it, and why.</T></p>
      <label className="field"><span><T>Reason (at least 10 characters)</T></span>
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} />
        <span className="hint-text">{reason.trim().length} <T>/ 10 minimum</T></span>
      </label>
      <label className="field"><span><T>Type</T> <b className="mono">{s.reference}</b> <T>to confirm</T></span>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} className="mono" />
      </label>
      {err && <p className="form-error" role="alert">{err}</p>}
      {after === 'stay' && null}
    </Modal>
  );
}
