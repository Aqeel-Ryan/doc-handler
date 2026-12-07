'use client';
import { T } from '@/components/T';

/**
 * Decision 64: a bare '$' was read as USD, a bare dirham as AED (and, by the owner's ruling in 3.3, a bare Arabic دولار as USD and درهم as AED). The word it was assumed from is shown, small,
 * beside the price ("read from $"; an Arabic word as written, "read from دولار"). Nothing to confirm: the currency stays
 * editable where it always was (Edit on the price), and a person's correction takes the mark away.
 */
export function AssumedCurrency({ from, currency }: { from: string | null | undefined; currency?: string }) {
  if (!from) return null;
  return (
    <span className="small muted" data-testid="currency-assumed" data-from={from} data-currency={currency ?? ''}>
      {' '}({from === '$' ? <T>read from $</T> : from === 'dirham' ? <T>read from dirham</T> : <bdi><T vars={{ word: from }}>{'read from {word}'}</T></bdi>})
    </span>
  );
}
