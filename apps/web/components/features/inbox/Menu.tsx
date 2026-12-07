'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '@/components/ui';

/** One line of a menu. `role`: a plain action, one of a group of choices (radio), or an on/off (checkbox). `group`: a small heading shown above this item. */
export interface MenuEntry {
  id: string; label: string; testId: string; onSelect: () => void;
  role?: 'menuitem' | 'menuitemradio' | 'menuitemcheckbox'; checked?: boolean; disabled?: boolean; icon?: IconName; group?: string; sep?: boolean;
}

/**
 * A menu (WAI-ARIA menu pattern), in MARSA's own look: opened at a point (right-click, Shift+F10) or under a button. Up / Down / Home / End move, Enter or Space chooses, Escape closes and gives the focus
 * back, Tab closes, a click outside closes. Keys pressed in it never reach the inbox's shortcuts.
 */
export function Menu({ label, entries, at, onClose, testId }: {
  label: string; entries: MenuEntry[]; at: { x: number; y: number }; onClose: (refocus: boolean) => void; testId: string;
}) {
  const box = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState(at);
  const items = () => Array.from(box.current?.querySelectorAll<HTMLButtonElement>('[data-menu-item]:not([disabled])') ?? []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.max(4, Math.min(at.x, window.innerWidth - r.width - 4)), y: Math.max(4, Math.min(at.y, window.innerHeight - r.height - 4)) });
  }, [at.x, at.y]);
  useEffect(() => {
    items()[0]?.focus();
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(false); };
    const blur = () => onClose(false);
    document.addEventListener('mousedown', away, true);
    window.addEventListener('blur', blur);
    window.addEventListener('resize', blur);
    return () => { document.removeEventListener('mousedown', away, true); window.removeEventListener('blur', blur); window.removeEventListener('resize', blur); };
  }, []);
  function onKey(e: React.KeyboardEvent) {
    e.stopPropagation();
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => { e.preventDefault(); list[(n + list.length) % list.length]?.focus(); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Escape') { e.preventDefault(); onClose(true); }
    else if (e.key === 'Tab') { e.preventDefault(); onClose(true); }
  }
  return (
    <ul ref={box} role="menu" aria-label={label} className="inbox-menu" data-testid={testId} style={{ insetInlineStart: 'auto', left: pos.x, top: pos.y }} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
      {entries.map((m) => (
        <li key={m.id} role="none" className={m.sep ? 'menu-sep' : undefined}>
          {m.group && <span className="menu-group" aria-hidden="true">{m.group}</span>}
          <button type="button" role={m.role ?? 'menuitem'} aria-checked={m.role && m.role !== 'menuitem' ? !!m.checked : undefined} disabled={m.disabled} tabIndex={-1} data-menu-item="" data-testid={m.testId}
            className="menu-item" onClick={() => { onClose(true); m.onSelect(); }}>
            <span className="menu-tick" aria-hidden="true">{m.role && m.role !== 'menuitem' ? (m.checked ? <Icon name="check" size={16} /> : null) : m.icon ? <Icon name={m.icon} size={16} /> : null}</span>
            <span>{m.label}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A button that opens a menu under itself (aria-haspopup). */
export function MenuButton({ label, children, entries, testId, menuTestId, className = 'button small', disabled }: {
  label: string; children: React.ReactNode; entries: MenuEntry[]; testId: string; menuTestId: string; className?: string; disabled?: boolean;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const open = () => {
    const r = btn.current!.getBoundingClientRect();
    const rtl = getComputedStyle(btn.current!).direction === 'rtl';
    setAt({ x: rtl ? r.right - 220 : r.left, y: r.bottom + 4 });
  };
  return (
    <>
      <button ref={btn} type="button" className={className} aria-haspopup="menu" aria-expanded={!!at} disabled={disabled} data-testid={testId}
        onClick={() => (at ? setAt(null) : open())} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); open(); } }}>
        {children}
      </button>
      {at && <Menu label={label} entries={entries} at={at} testId={menuTestId} onClose={(refocus) => { setAt(null); if (refocus) btn.current?.focus(); }} />}
    </>
  );
}
