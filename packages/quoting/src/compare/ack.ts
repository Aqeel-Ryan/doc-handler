// The acknowledgement that lets an INCOMPLETE option be chosen, and the words the quotation then says about what is NOT included. PURE.
// Nothing here ever says something is included: an exclusion line exists only for a component the option did not price (or a charge whose quantity the RFQ does not state), and what was priced has no line.

/** 'charges': the charge lines whose quantity the RFQ does not state (owner, 2026-12-08), in sections the option prices: acknowledged together, stated one by one as not included. */
export type Unpriced = 'origin' | 'destination' | 'charges';
export interface ReasonLike { code: string; component: string; text?: string; params?: Record<string, string> }

/** One charge line of an option that is not priced because the RFQ does not state its quantity: its label (the partner's or the person's words), its section, and its charge-type code (ref_charge_type) when the rules recognised the label. */
export interface UnpricedCharge { label: string; section: string; charge_type?: string }
/** One thing that is not priced in an option, as the coordinator must acknowledge it. `codes` are the stored reason codes behind it; `charges` the lines of a 'charges' item. */
export interface UnpricedItem { component: Unpriced; codes: string[]; text: string; charges?: UnpricedCharge[] }
/** What the quotation says is not included: a component (origin, destination), or one charge whose quantity was not stated (with its label). See EXCLUSION_WORDS and exclusionText. */
export type Exclusion = { component: 'origin' | 'destination'; code: 'not_included' } | { component: 'charges'; code: 'charge_not_included'; label: string; section: string; charge_type?: string };

/** The code of a charge line whose quantity the RFQ does not state (the charge reader's note, raised as an incomplete reason only in a section the option prices). */
export const CHARGE_QTY_MISSING = 'charge_qty_missing';

const SECTION_WORDS: Record<string, { en: string; ar: string }> = {
  origin: { en: 'origin', ar: 'المنشأ' }, destination: { en: 'destination', ar: 'الوجهة' }, freight: { en: 'freight', ar: 'الشحن' }, other: { en: 'other', ar: 'أخرى' },
};
/** The sentence of an unpriced item in a language. */
export function unpricedText(i: { component: Unpriced; charges?: UnpricedCharge[] }, lang: 'en' | 'ar' = 'en'): string {
  if (i.component === 'origin') return lang === 'ar' ? 'رسوم المنشأ غير مسعّرة' : 'Origin charges are not priced';
  if (i.component === 'destination') return lang === 'ar' ? 'رسوم الوجهة غير مسعّرة' : 'Destination charges are not priced';
  const list = (i.charges ?? []).map((c) => `${c.label} (${(SECTION_WORDS[c.section] ?? SECTION_WORDS.other!)[lang]})`).join(lang === 'ar' ? '، ' : ', ');
  return lang === 'ar' ? `رسوم لا يذكر الطلب كميتها غير مسعّرة: ${list}` : `Charges whose quantity the RFQ does not state are not priced: ${list}`;
}

/**
 * The origin and destination charges that nobody priced in an option (from its stored reasons), the charge lines whose quantity the RFQ does not state (one 'charges' item), and the reasons that can
 * NEVER be acknowledged: the freight itself unpriced, or a reason about the whole RFQ (EXW seller: nothing to price). An option with a blocking reason cannot be chosen, with or without an acknowledgement.
 */
export function unpricedItems(reasons: ReasonLike[], lang: 'en' | 'ar' = 'en'): { items: UnpricedItem[]; blocking: ReasonLike[] } {
  const items: UnpricedItem[] = [];
  const blocking: ReasonLike[] = [];
  for (const r of reasons) {
    if (r.code === CHARGE_QTY_MISSING) {
      const label = String(r.params?.label ?? '').trim() || 'Charge';
      const section = String(r.params?.section ?? r.component);
      const type = String(r.params?.charge_type ?? '').trim();
      const ch: UnpricedCharge = { label, section, ...(type ? { charge_type: type } : {}) };
      const it = items.find((i) => i.component === 'charges');
      if (it) { if (!it.charges!.some((c) => c.label === label && c.section === section)) it.charges!.push(ch); }
      else items.push({ component: 'charges', codes: [CHARGE_QTY_MISSING], text: '', charges: [ch] });
    } else if (r.component === 'origin' || r.component === 'destination') {
      const it = items.find((i) => i.component === r.component);
      if (it) { if (!it.codes.includes(r.code)) it.codes.push(r.code); } else items.push({ component: r.component, codes: [r.code], text: '' });
    } else blocking.push(r);
  }
  const order = (c: Unpriced) => (c === 'origin' ? 0 : c === 'destination' ? 1 : 2);
  items.sort((a, b) => order(a.component) - order(b.component));
  for (const i of items) i.text = unpricedText(i, lang);
  return { items, blocking };
}

/** The key of one charge line in an acknowledgement: its section and its label (case and spaces ignored). */
const chargeKey = (c: { label: string; section: string }): string => `${String(c.section).trim().toLowerCase()}|${String(c.label).replace(/\s+/g, ' ').trim().toLowerCase()}`;

/**
 * The items not yet acknowledged. An item is acknowledged by its component name ("destination", "charges") or by all of its reason codes.
 * `ackedCharges`: the charge lines a STORED acknowledgement covered (rfq.chosen_ack.charges). When given, a 'charges' item counts as acknowledged only when every charge line it holds now was among
 * them: when the set of charges whose quantity is not stated grows or changes, a new acknowledgement is needed (a set that only shrank is still covered: fewer lines are excluded). A stored
 * acknowledgement without the list (or with an empty one) never covers a 'charges' item. Not given (a person acknowledging the option in front of them now): the component name or codes suffice.
 */
export function ackSatisfied(items: UnpricedItem[], acknowledged: string[], ackedCharges?: ReadonlyArray<{ label: string; section: string }> | null): { ok: boolean; missing: UnpricedItem[] } {
  const a = new Set(acknowledged.map((x) => String(x).trim().toLowerCase()));
  const covered = ackedCharges === undefined ? null : new Set((ackedCharges ?? []).map(chargeKey));
  const chargesCovered = (i: UnpricedItem) => i.component !== 'charges' || covered === null || (i.charges ?? []).every((c) => covered.has(chargeKey(c)));
  const missing = items.filter((i) => !((a.has(i.component) || i.codes.every((c) => a.has(c.toLowerCase()))) && chargesCovered(i)));
  return { ok: missing.length === 0, missing };
}
/** The acknowledgement as stored on the RFQ (rfq.chosen_ack): the components, and the charge lines it covered. */
export const storedAck = (raw: unknown): { components: string[]; charges: Array<{ label: string; section: string }> } | null => {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { components?: unknown; charges?: unknown };
  const components = Array.isArray(r.components) ? r.components.map(String) : [];
  const charges = Array.isArray(r.charges) ? r.charges.filter((c): c is { label: string; section: string } => !!c && typeof c.label === 'string' && typeof c.section === 'string') : [];
  return { components, charges };
};

/** The statements of the quotation for the unpriced items: one per component, origin first, then one per charge whose quantity was not stated. */
export const exclusionLines = (items: Array<{ component: Unpriced; charges?: UnpricedCharge[] }>): Exclusion[] => items.flatMap((i): Exclusion[] => (i.component === 'charges'
  ? (i.charges ?? []).map((c) => ({ component: 'charges' as const, code: 'charge_not_included' as const, label: c.label, section: c.section, ...(c.charge_type ? { charge_type: c.charge_type } : {}) }))
  : [{ component: i.component, code: 'not_included' as const }]));

export const EXCLUSION_WORDS: Record<'origin' | 'destination', { en: string; ar: string }> = {
  origin: { en: 'Origin charges not included', ar: 'رسوم المنشأ غير مشمولة' },
  destination: { en: 'Destination charges not included', ar: 'رسوم الوجهة غير مشمولة' },
};
/** The words of a charge stated as not included because its quantity was not stated ({label}: the charge-type name, ref_charge_type, when the type is known; the partner's own label only when it is not: namedExclusions). */
export const CHARGE_EXCLUSION_WORDS = { en: '{label} not included (its quantity was not stated)', ar: '{label} غير مشمولة (لم تُذكر كميتها)' } as const;
/** The line for one exclusion in a language. */
export const exclusionText = (e: Exclusion | { component: 'origin' | 'destination' }, lang: 'en' | 'ar'): string => (e.component === 'charges'
  ? CHARGE_EXCLUSION_WORDS[lang].replace('{label}', (e as { label?: string }).label ?? '')
  : EXCLUSION_WORDS[e.component][lang]);

/**
 * The exclusions as the CUSTOMER reads them: a charge whose type is known (ref_charge_type) is named by the type's name, not by the partner's own label (which may be the partner's shorthand or
 * hold their wording); the label is kept only when no type is known ('other' counts as not known). `typeNames`: code -> name, from ref_charge_type.
 */
export const namedExclusions = (ex: Exclusion[], typeNames: ReadonlyMap<string, string>): Exclusion[] => ex.map((e) => {
  if (e.component !== 'charges' || !e.charge_type || e.charge_type === 'other') return e;
  const name = typeNames.get(e.charge_type);
  return name ? { ...e, label: name } : e;
});
