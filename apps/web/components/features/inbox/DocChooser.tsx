'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui';

export interface DocItem { label: string; sub?: string; href: string; group?: string; current?: boolean }

/** A button that opens a menu of what can be shown (Details, then each attached file), with the current one marked. */
export function DocChooser({ title, icon = 'file', items, ariaLabel }: { title: string; icon?: 'file'; items: DocItem[]; ariaLabel: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  const groups = [...new Set(items.map((i) => i.group ?? ''))];
  return (
    <div className="mv-chooser" ref={ref}>
      <button type="button" className="mv-chip" aria-haspopup="true" aria-expanded={open} aria-label={ariaLabel} onClick={() => setOpen(!open)}><Icon name={icon} size={16} />{title}<Icon name="chevronDown" size={14} /></button>
      {open && (
        <div className="mv-chmenu" role="menu">
          {groups.map((g) => (
            <div key={g}>
              {g && <div className="mv-chgroup">{g}</div>}
              {items.filter((i) => (i.group ?? '') === g).map((i) => (
                <Link key={i.href + i.label} role="menuitem" href={i.href} aria-current={i.current ? 'true' : undefined} onClick={() => setOpen(false)}><Icon name="file" size={16} /><span><b>{i.label}</b>{i.sub && <small>{i.sub}</small>}</span></Link>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
