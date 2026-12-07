'use client';
import { T } from '@/components/T';

/**
 * Decision 64: a bare '$' was read as USD, a bare dirham as AED. The word it was assumed from is shown, small, beside the price ("read from $"). Nothing to confirm: the currency stays
 * editable where it always was (Edit on the price), and a person's correction takes the mark away.
 */
export function AssumedCurrency({ from, currency }: { from: string | null | undefined; currency?: string }) {
  if (!from) return null;
  return (
    <span className="small muted" data-testid="currency-assumed" data-from={from} data-currency={currency ?? ''}>
      {' '}({from === '$' ? <T>read from $</T> : <T>read from dirham</T>})
    </span>
  );
}
