'use client';
import { useEffect, useRef } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[contenteditable="true"],[tabindex]:not([tabindex="-1"])';

/** The focusable things inside a box, in tab order, that are on screen. */
export const focusablesIn = (box: HTMLElement): HTMLElement[] => Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);

/**
 * A focus trap for a box: Tab and Shift+Tab stay inside it, and Escape calls `onEscape`. Used by every dialog here (and by the compose pane when it is a full-screen dialog on a narrow screen).
 * A key handler for the box's `onKeyDown`.
 */
export function trapKeys(box: HTMLElement | null, e: { key: string; shiftKey: boolean; preventDefault(): void; stopPropagation(): void }, onEscape?: () => void): void {
  if (!box) return;
  if (e.key === 'Escape' && onEscape) { e.preventDefault(); e.stopPropagation(); onEscape(); return; }
  if (e.key !== 'Tab') return;
  const items = focusablesIn(box);
  if (items.length === 0) { e.preventDefault(); return; }
  const first = items[0]!, last = items[items.length - 1]!;
  const active = document.activeElement as HTMLElement | null;
  if (e.shiftKey && (active === first || !box.contains(active))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (active === last || !box.contains(active))) { e.preventDefault(); first.focus(); }
}

/**
 * A modal dialog: a dark backdrop, a labelled box, focus moves in when it opens and back to where it was when it closes, Tab stays inside, Escape asks `onEscape`.
 * `alert`: a question that needs an answer (role alertdialog).
 */
export function Dialog({ labelledBy, onEscape, children, alert = false, testId, className = '', wide = false }: { labelledBy: string; onEscape?: () => void; children: React.ReactNode; alert?: boolean; testId?: string; className?: string; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    const first = box.current ? focusablesIn(box.current)[0] : null;
    (first ?? box.current)?.focus();
    return () => { if (was && document.contains(was)) was.focus(); };
  }, []);
  return (
    <div className="dialog-scrim">
      <div ref={box} tabIndex={-1} role={alert ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby={labelledBy} data-testid={testId} className={`dialog-box${wide ? ' wide' : ''} ${className}`.trim()} onKeyDown={(e) => trapKeys(box.current, e, onEscape)}>
        {children}
      </div>
    </div>
  );
}
