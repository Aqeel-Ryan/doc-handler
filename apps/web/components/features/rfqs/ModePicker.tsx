'use client';
import { MODES, MODE_META } from '@/lib/rfq';
import type { Mode } from '@/lib/types';
import { Icon } from '@/components/ui';
import { TD, useTr } from '@/components/T';

/** The five modes as five choices with an icon and a word each. A real radio group: arrow keys move, the chosen one is checked. */
export function ModePicker({ value, onChange, disabled }: { value: Mode | null; onChange: (m: Mode) => void; disabled?: boolean }) {
  const tr = useTr();
  return (
    <div className="mode-picker" role="radiogroup" aria-label={tr('Mode')}>
      {MODES.map((m) => (
        <button key={m} type="button" role="radio" aria-checked={value === m} tabIndex={value === m || (!value && m === 'FCL') ? 0 : -1} disabled={disabled} className="mode-choice" data-testid={`mode-${m}`}
          onClick={() => onChange(m)}
          onKeyDown={(e) => {
            const i = MODES.indexOf(m); const rtl = document.documentElement.dir === 'rtl';
            const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const next = MODES[(i + step + MODES.length) % MODES.length]!;
            onChange(next);
            (e.currentTarget.parentElement?.querySelector(`[data-testid="mode-${next}"]`) as HTMLElement | null)?.focus();
          }}>
          <Icon name={MODE_META[m].icon} size={22} /><span><TD>{MODE_META[m].label}</TD></span>
        </button>
      ))}
    </div>
  );
}
