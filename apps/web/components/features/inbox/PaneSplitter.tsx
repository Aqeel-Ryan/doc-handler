'use client';
import { useRef } from 'react';
import { PANE_LIMITS, clampPane, paneStep } from '@/lib/inbox';

/**
 * The border between two panes that the person drags to resize them (decision 59: as in Outlook). A real separator (role="separator", with its value and limits): the arrow keys move it 16 px a press,
 * Home and End go to the limits. `which` says what it sizes: the folder pane's width, the list's width (reading pane on the right) or the list's height (reading pane at the bottom). It changes only the
 * layout: it opens nothing and marks nothing.
 */
export function PaneSplitter({ which, value, label, onMove, onDone, testId }: {
  which: keyof typeof PANE_LIMITS; value: number; label: string; onMove: (px: number) => void; onDone: (px: number) => void; testId: string;
}) {
  const drag = useRef<{ start: number; from: number; rtl: boolean; last: number } | null>(null);
  const horizontal = which === 'listH';
  return (
    <div
      role="separator" tabIndex={0} aria-label={label} aria-orientation={horizontal ? 'horizontal' : 'vertical'}
      aria-valuenow={value} aria-valuemin={PANE_LIMITS[which][0]} aria-valuemax={PANE_LIMITS[which][1]}
      className={`pane-splitter ${horizontal ? 'h' : 'v'}`} data-testid={testId}
      onKeyDown={(e) => {
        const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
        const next = paneStep(which, value, e.key, rtl);
        if (next === null) return;
        e.preventDefault(); e.stopPropagation();
        onMove(next); onDone(next);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { start: horizontal ? e.clientY : e.clientX, from: value, rtl: getComputedStyle(e.currentTarget).direction === 'rtl', last: value };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const delta = (horizontal ? e.clientY : e.clientX) - d.start;
        d.last = clampPane(which, d.from + (horizontal ? delta : d.rtl ? -delta : delta));
        onMove(d.last);
      }}
      onPointerUp={(e) => { const d = drag.current; drag.current = null; if (d) { e.currentTarget.releasePointerCapture(e.pointerId); onDone(d.last); } }}
      onPointerCancel={() => { const d = drag.current; drag.current = null; if (d) onDone(d.last); }}
    />
  );
}
