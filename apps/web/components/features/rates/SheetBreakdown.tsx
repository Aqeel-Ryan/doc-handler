'use client';
import type { SourcingQuote } from '@/lib/types';
import { money } from '@/lib/sourcing';
import { T, useTr } from '@/components/T';

/** How a price from a rate sheet was worked out: one line per step, each with the row number of the sheet it came from. */
export function SheetBreakdown({ charges }: { charges: SourcingQuote['charges'] }) {
  const tr = useTr();
  const steps = charges.filter((c) => c.sheet);
  if (steps.length === 0) return null;
  return (
    <details data-testid="sheet-breakdown">
      <summary className="small"><T>How the price was worked out</T></summary>
      <ul className="plain-list small">
        {steps.map((c, i) => {
          const s = c.sheet!;
          const total = `${c.currency} ${money(c.total ?? 0)}`;
          const label = c.label;
          const text = s.kind === 'minimum' ? tr('Line {line}: {label}: the sheet’s minimum charge, {total}', { line: s.line_no, label, total })
            : s.basis === 'percent_of_freight' ? tr('Line {line}: {label}: {pct} % of the freight, {total}', { line: s.line_no, label, pct: money(c.amount), total })
              : s.break_from_kg != null ? tr('Line {line}: {label}: {qty} kg x {price} (the break from {from} kg) = {total}', { line: s.line_no, label, qty: money(s.quantity), price: `${c.currency} ${money(c.amount)}`, from: s.break_from_kg, total })
                : tr('Line {line}: {label}: {qty} x {price} = {total}', { line: s.line_no, label, qty: money(s.quantity), price: `${c.currency} ${money(c.amount)}`, total });
          // round 3.0: a per-cbm (W/M) quantity under 1 is charged as 1 cbm, the LCL minimum, and said
          const min = s.note === 'lcl_minimum' ? ` ${tr('(the LCL minimum of 1 cbm: the cargo is {wm} cbm W/M)', { wm: String(s.note_params?.wm ?? '') })}` : '';
          return <li key={i} data-testid="sheet-step" data-line={s.line_no} data-section={c.section} data-note={s.note}><span dir="auto">{text}{min}</span></li>;
        })}
      </ul>
    </details>
  );
}
