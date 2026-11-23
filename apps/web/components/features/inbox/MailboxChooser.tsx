'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

/** Which mailboxes the list shows: a checklist, "All mailboxes" on top. Search always covers all of them. */
export function MailboxChooser({ boxes, selected, base }: { boxes: Array<{ id: string; address: string }>; selected: string[]; base: Record<string, string> }) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  const all = selected.length === 0 || selected.length === boxes.length;
  const go = (ids: string[]) => { const p = new URLSearchParams(base); if (ids.length && ids.length < boxes.length) p.set('mailbox', ids.join(',')); router.push(`/inbox?${p}`); };
  const toggle = (id: string) => { const cur = all ? boxes.map((b) => b.id) : selected; const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]; go(next.length ? next : []); };
  const label = all ? tr('All') : boxes.filter((b) => selected.includes(b.id)).map((b) => b.address.split('@')[0]).join(', ');
  return (
    <div className="mv-boxsel" ref={ref}>
      <button type="button" className="mv-boxbtn" aria-haspopup="true" aria-expanded={open} aria-label={`${tr('Choose mailbox')}: ${label}`} onClick={() => setOpen(!open)}>
        <Icon name="mail" size={16} />{label}<Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <div className="mv-boxmenu" role="menu">
          <label><input type="checkbox" checked={all} onChange={() => go([])} /><b><T>All mailboxes</T></b></label>
          <hr />
          {boxes.map((b) => <label key={b.id}><input type="checkbox" checked={all || selected.includes(b.id)} onChange={() => toggle(b.id)} />{b.address}</label>)}
          <p className="small muted"><T>Search always covers all mailboxes.</T></p>
        </div>
      )}
    </div>
  );
}
