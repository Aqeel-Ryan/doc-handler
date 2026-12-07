import { currencyAssumedIn } from '@spot/kernel';
import type { PartnerReplyRead } from '../contracts.ts';

/**
 * Decision 64, one choke point for the rules and the model: a USD price read from a bare '$', or an AED price read from a bare dirham, in a mail that never names the currency itself,
 * carries the word it was assumed from (evidence key `currency_assumed`; on an option, `currency_assumed`). The price step shows it beside the figure ("read from $"); the currency stays editable.
 */
export function markAssumedCurrency(read: PartnerReplyRead, text: string): PartnerReplyRead {
  if (!read) return read;
  if (read.kind === 'quote') {
    const from = currencyAssumedIn(text, read.currency);
    return from ? { ...read, evidence: { ...read.evidence, currency_assumed: from } } : read;
  }
  if (read.kind === 'options') {
    let any = false;
    const options = read.options.map((o) => { const from = o.currency ? currencyAssumedIn(text, o.currency) : null; if (from) any = true; return from ? { ...o, currency_assumed: from } : o; });
    return any ? { ...read, options } : read;
  }
  return read;
}
