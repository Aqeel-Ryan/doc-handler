'use client';
import type { ReactNode } from 'react';

/** A segmented control: real buttons, the chosen one has aria-pressed="true". The group is named by `label` (already translated). */
export function Segmented<V extends string>({ label, value, options, onChange, testId }: {
  label: string; value: V; options: Array<{ value: V; label: ReactNode; count?: number }>; onChange: (v: V) => void; testId?: string;
}) {
  return (
    <div className="seg-group" role="group" aria-label={label} data-testid={testId}>
      {options.map((o) => (
        <button key={o.value} type="button" className="seg-btn" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count !== undefined && <span className="count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}
