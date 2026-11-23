'use client';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTr } from '@/components/T';

const KEY = 'marsa.inbox.widths';

/** Three panes side by side; the two dividers can be dragged (or moved with the arrow keys) and the widths are remembered on this device. */
export function MailGrid({ list, read, side }: { list: ReactNode; read: ReactNode; side: ReactNode | null }) {
  const tr = useTr();
  const [w, setW] = useState<[number, number]>([380, 340]);
  const drag = useRef<{ which: 0 | 1; x: number; start: number } | null>(null);
  useEffect(() => { try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (Array.isArray(s) && s.length === 2) setW([clamp(s[0], 260, 560), clamp(s[1], 260, 640)]); } catch { /* none saved */ } }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(w)); } catch { /* private window */ } }, [w]);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current; if (!d) return;
      const rtl = document.documentElement.dir === 'rtl';
      const dx = (e.clientX - d.x) * (rtl ? -1 : 1) * (d.which === 0 ? 1 : -1);
      setW((cur) => (d.which === 0 ? [clamp(d.start + dx, 260, 560), cur[1]] : [cur[0], clamp(d.start + dx, 260, 640)]));
    };
    const up = () => { drag.current = null; document.body.style.userSelect = ''; };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, []);
  const start = (which: 0 | 1) => (e: React.PointerEvent) => { drag.current = { which, x: e.clientX, start: w[which] }; document.body.style.userSelect = 'none'; e.preventDefault(); };
  const key = (which: 0 | 1) => (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? -20 : e.key === 'ArrowRight' ? 20 : 0; if (!step) return;
    const rtl = document.documentElement.dir === 'rtl';
    const dx = step * (rtl ? -1 : 1) * (which === 0 ? 1 : -1);
    setW((cur) => (which === 0 ? [clamp(cur[0] + dx, 260, 560), cur[1]] : [cur[0], clamp(cur[1] + dx, 260, 640)]));
  };
  return (
    <div className="mailview" data-noside={side ? undefined : ''} style={{ ['--mv-list' as string]: `${w[0]}px`, ['--mv-side' as string]: `${w[1]}px` }}>
      <Fragment key="list">{list}</Fragment>
      <div className="mv-split" role="separator" aria-orientation="vertical" aria-label={tr('Width of conversation list')} aria-valuenow={w[0]} aria-valuemin={260} aria-valuemax={560} tabIndex={0} onPointerDown={start(0)} onKeyDown={key(0)} />
      <Fragment key="read">{read}</Fragment>
      {side && <div className="mv-split" role="separator" aria-orientation="vertical" aria-label={tr('Width of side panel')} aria-valuenow={w[1]} aria-valuemin={260} aria-valuemax={640} tabIndex={0} onPointerDown={start(1)} onKeyDown={key(1)} />}
      {side && <Fragment key="side">{side}</Fragment>}
    </div>
  );
}
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, Number(n) || a));
