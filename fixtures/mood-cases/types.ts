import type { MoodKind } from '../../packages/signals/src/index.ts';

/**
 * One SYNTHETIC customer mail and what a person reads in it. Written BEFORE the recording run; never changed after it.
 *   must     labels a person sees and the product should show (missing one = a MISSED label)
 *   may      labels a person would accept but does not require
 *   anything else that is shown = a WRONG label (shown but should not be)
 *   count    for a reminder, the number a person reads (checked and reported, not a pass/fail of the label)
 */
export interface MoodCase {
  id: string;
  lang: 'en' | 'ar';
  group: string;
  /** How many mails the customer sent on this RFQ before this one. */
  earlier: number;
  mail: string;
  must: MoodKind[];
  may: MoodKind[];
  count?: number;
  note?: string;
}
