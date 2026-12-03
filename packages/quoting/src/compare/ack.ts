// The acknowledgement that lets an INCOMPLETE option be chosen, and the words the quotation then says about what is NOT included. PURE.
// Nothing here ever says something is included: an exclusion line exists only for a component the option did not price, and a component that was priced has no line.

export type Unpriced = 'origin' | 'destination';
export interface ReasonLike { code: string; component: string; text?: string }

/** One thing that is not priced in an option, as the coordinator must acknowledge it. `codes` are the stored reason codes behind it. */
export interface UnpricedItem { component: Unpriced; codes: string[]; text: string }
/** What the quotation says is not included: the component and the code of the sentence (see EXCLUSION_WORDS). */
export interface Exclusion { component: Unpriced; code: 'not_included' }

const TEXT: Record<Unpriced, string> = { origin: 'Origin charges are not priced', destination: 'Destination charges are not priced' };

/**
 * The origin and destination charges that nobody priced in an option (from its stored reasons), and the reasons that can NEVER be acknowledged: the freight itself unpriced, or
 * a reason about the whole RFQ (EXW seller: nothing to price). An option with a blocking reason cannot be chosen, with or without an acknowledgement.
 */
export function unpricedItems(reasons: ReasonLike[]): { items: UnpricedItem[]; blocking: ReasonLike[] } {
  const items: UnpricedItem[] = [];
  const blocking: ReasonLike[] = [];
  for (const r of reasons) {
    if (r.component === 'origin' || r.component === 'destination') {
      const it = items.find((i) => i.component === r.component);
      if (it) { if (!it.codes.includes(r.code)) it.codes.push(r.code); } else items.push({ component: r.component, codes: [r.code], text: TEXT[r.component] });
    } else blocking.push(r);
  }
  const order = (c: Unpriced) => (c === 'origin' ? 0 : 1);
  items.sort((a, b) => order(a.component) - order(b.component));
  return { items, blocking };
}

/** The items not yet acknowledged. An item is acknowledged by its component name ("destination") or by all of its reason codes. */
export function ackSatisfied(items: UnpricedItem[], acknowledged: string[]): { ok: boolean; missing: UnpricedItem[] } {
  const a = new Set(acknowledged.map((x) => String(x).trim().toLowerCase()));
  const missing = items.filter((i) => !(a.has(i.component) || i.codes.every((c) => a.has(c.toLowerCase()))));
  return { ok: missing.length === 0, missing };
}

/** The statements of the quotation for the unpriced items: one per component, origin first. */
export const exclusionLines = (items: Array<{ component: Unpriced }>): Exclusion[] => items.map((i) => ({ component: i.component, code: 'not_included' as const }));

export const EXCLUSION_WORDS: Record<Unpriced, { en: string; ar: string }> = {
  origin: { en: 'Origin charges not included', ar: 'رسوم المنشأ غير مشمولة' },
  destination: { en: 'Destination charges not included', ar: 'رسوم الوجهة غير مشمولة' },
};
/** The line for one exclusion in a language. */
export const exclusionText = (e: { component: Unpriced }, lang: 'en' | 'ar'): string => EXCLUSION_WORDS[e.component][lang];
