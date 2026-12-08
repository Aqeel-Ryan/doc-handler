// The acknowledgement that lets an INCOMPLETE option be chosen, and the words the quotation then says about what is NOT included. PURE.
// Nothing here ever says something is included: an exclusion line exists only for a component the option did not price (or a charge whose quantity the RFQ does not state), and what was priced has no line.

/** 'charges': the charge lines whose quantity the RFQ does not state (owner, 2026-12-08), in sections the option prices: acknowledged together, stated one by one as not included. */
export type Unpriced = 'origin' | 'destination' | 'charges';
export interface ReasonLike { code: string; component: string; text?: string; params?: Record<string, string> }

/** One charge line of an option that is not priced because the RFQ does not state its quantity: its label (the partner's or the person's words), its section, and its charge-type code (ref_charge_type) when the rules recognised the label. */
export interface UnpricedCharge { label: string; section: string; charge_type?: string }
/**
 * Round 5.0 (DESTINATION-CHARGES.md): one exact part of the destination that is not priced, from the stored reasons: the destination CHARGES at a place (`at`: where the rate stops, else the destination;
 * empty when the place is not known), or the DELIVERY from where the rate stops (`from`, when known) to the destination (`to`). `leg`: the lane, on a two-lane option.
 */
export type DestPart = { kind: 'charges'; at: string | null; /** the charges where the rate stops, the place not named (third W3 review): never the plain destination words */ stop?: true; leg?: string } | { kind: 'delivery'; from: string | null; to: string | null; leg?: string };
/** One thing that is not priced in an option, as the coordinator must acknowledge it. `codes` are the stored reason codes behind it; `charges` the lines of a 'charges' item; `parts` what exactly of the destination. */
export interface UnpricedItem { component: Unpriced; codes: string[]; text: string; charges?: UnpricedCharge[]; parts?: DestPart[];
  /**
   * Round 5.0 (rows R, Q): the partner says nothing of the destination charges, and the person must SAY which: "Included in the partner's price" or "Not included" (with what our tariff would add, in the
   * company currency, when it has a line). Answered by `destination:included` / `destination:not_included` among the acknowledged reasons; a plain "destination" tick is not an answer.
   */
  ask?: { quote: string; dest: string; tariff: string | null; currency: string | null } }
/**
 * What the quotation says is not included: a component (origin, destination), or one charge whose quantity was not stated (with its label). See EXCLUSION_WORDS and exclusionText.
 * Round 5.0: a destination exclusion names WHERE: `at` (the charges at that place) or code 'delivery_not_included' with `from` and `to`; `leg` on a two-lane RFQ. Old rows (no place) keep the plain words.
 */
export type Exclusion = { component: 'origin' | 'destination'; code: 'not_included'; at?: string; at_stop?: true; leg?: string }
  | { component: 'destination'; code: 'delivery_not_included'; from?: string; to?: string; leg?: string }
  | { component: 'charges'; code: 'charge_not_included'; label: string; section: string; charge_type?: string };

/** Round 5.0: the code of the question about destination charges the partner says nothing of (rows R, Q of DESTINATION-CHARGES.md). */
export const DEST_CHARGES_ASK = 'dest_charges_ask';
/** The question, by name ({dest}: the destination). */
export const DEST_CHARGES_QUESTION = { en: 'The partner’s price does not say whether destination charges at {dest} are included', ar: 'لا يذكر سعر الشريك إن كانت رسوم الوجهة في {dest} مشمولة' } as const;
/** The person's answer among the acknowledged reasons: `destination:included` or `destination:not_included`. */
export const destChargesAnswerOf = (acknowledged: readonly string[]): 'included' | 'not_included' | null => {
  const a = acknowledged.map((x) => String(x).trim().toLowerCase());
  return a.includes('destination:included') ? 'included' : a.includes('destination:not_included') ? 'not_included' : null;
};

/** The code of a charge line whose quantity the RFQ does not state (the charge reader's note, raised as an incomplete reason only in a section the option prices). */
export const CHARGE_QTY_MISSING = 'charge_qty_missing';

const SECTION_WORDS: Record<string, { en: string; ar: string }> = {
  origin: { en: 'origin', ar: 'المنشأ' }, destination: { en: 'destination', ar: 'الوجهة' }, freight: { en: 'freight', ar: 'الشحن' }, other: { en: 'other', ar: 'أخرى' },
};
/** One exact destination part, as the person acknowledges it ("Destination charges at Jebel Ali are not priced", "Delivery from Jebel Ali to Hamad is not priced"). */
export function destPartText(p: DestPart, lang: 'en' | 'ar', mode: 'unpriced' | 'excluded'): string {
  const lane = p.leg ? (lang === 'ar' ? ` (المسار ${p.leg})` : ` (lane ${p.leg})`) : '';
  if (p.kind === 'charges' && !p.at && p.stop) return `${DEST_STOP_WORDS[mode][lang]}${lane}`;
  if (p.kind === 'charges') {
    const w = p.at ? DEST_AT_WORDS[mode][lang].replace('{at}', p.at) : mode === 'unpriced' ? (lang === 'ar' ? 'رسوم الوجهة غير مسعّرة' : 'Destination charges are not priced') : EXCLUSION_WORDS.destination[lang];
    return `${w}${lane}`;
  }
  const w = p.from && p.to ? DELIVERY_WORDS[mode].fromTo[lang].replace('{from}', p.from).replace('{to}', p.to) : p.to ? DELIVERY_WORDS[mode].to[lang].replace('{to}', p.to) : DELIVERY_WORDS[mode].bare[lang];
  return `${w}${lane}`;
}
/** The sentence of an unpriced item in a language. */
export function unpricedText(i: { component: Unpriced; charges?: UnpricedCharge[]; parts?: DestPart[]; ask?: UnpricedItem['ask'] }, lang: 'en' | 'ar' = 'en'): string {
  if (i.component === 'origin') return lang === 'ar' ? 'رسوم المنشأ غير مسعّرة' : 'Origin charges are not priced';
  if (i.component === 'destination' && i.ask) return DEST_CHARGES_QUESTION[lang].replace('{dest}', i.ask.dest || (lang === 'ar' ? 'الوجهة' : 'the destination'));
  if (i.component === 'destination' && i.parts?.length) return i.parts.map((p) => destPartText(p, lang, 'unpriced')).join(lang === 'ar' ? '؛ ' : '; ');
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
  const specific: DestPart[] = [];
  let generic = false;
  for (const r of reasons) {
    if (r.code === CHARGE_QTY_MISSING) {
      const label = String(r.params?.label ?? '').trim() || 'Charge';
      const section = String(r.params?.section ?? r.component);
      const type = String(r.params?.charge_type ?? '').trim();
      const ch: UnpricedCharge = { label, section, ...(type ? { charge_type: type } : {}) };
      const it = items.find((i) => i.component === 'charges');
      if (it) { if (!it.charges!.some((c) => c.label === label && c.section === section)) it.charges!.push(ch); }
      else items.push({ component: 'charges', codes: [CHARGE_QTY_MISSING], text: '', charges: [ch] });
    } else if (r.component === 'destination' && r.code === DEST_CHARGES_ASK) {
      // the destination-charges question is its OWN item (second W3 review): on two lanes the delivery of lane 1 that stops short stays a separate line the person sees and ticks
      const p = r.params ?? {};
      items.push({ component: 'destination', codes: [DEST_CHARGES_ASK], text: '', ask: { quote: String(p.quote ?? ''), dest: String(p.dest ?? ''), tariff: p.tariff ? String(p.tariff) : null, currency: p.currency ? String(p.currency) : null } });
    } else if (r.component === 'origin' || r.component === 'destination') {
      let it = items.find((i) => i.component === r.component && !i.ask);
      if (it) { if (!it.codes.includes(r.code)) it.codes.push(r.code); } else { it = { component: r.component, codes: [r.code], text: '' }; items.push(it); }
      if (r.component === 'destination') {
        const part = destPartOf(r);
        if (part) { if (!specific.some((x) => JSON.stringify(x) === JSON.stringify(part))) specific.push(part); }
        else generic = true;
      }
    } else blocking.push(r);
  }
  // the exact parts (round 5.0); a destination reason with no place (the charges at the destination itself) keeps the plain line beside them. With no exact part at all the item is as it always was.
  const dest = items.find((i) => i.component === 'destination' && !i.ask);
  if (dest && specific.length) dest.parts = [...(generic ? [{ kind: 'charges' as const, at: null }] : []), ...specific];
  const order = (i: UnpricedItem) => (i.component === 'origin' ? 0 : i.component === 'destination' ? (i.ask ? 2 : 1) : 3);
  items.sort((a, b) => order(a) - order(b));
  for (const i of items) i.text = unpricedText(i, lang);
  return { items, blocking };
}

/**
 * The exact destination part a stored reason is about (round 5.0), when the reason says where: a stop-short reason is the DELIVERY (from `params.stops` to `params.dest`); an unpriced-destination reason
 * that names a place (stop_charges_excluded, dest_words_differ: the partner leaves out the charges where its rate stops) is the CHARGES at `params.at`. Every other destination reason (part_missing, no_rate:
 * the destination's own charges) has no place: the plain words "Destination charges not included".
 */
function destPartOf(r: ReasonLike): DestPart | null {
  const p = r.params ?? {};
  const leg = p.leg ? { leg: String(p.leg) } : {};
  // a stop-short reason written since round 5.0 always carries `dest` (empty when the lane has neither a name nor a locode: "Delivery to the destination not included", as coverage.ts says it); one without it is older
  if (r.code === 'stops_short') return p.stops?.trim() || p.dest !== undefined ? { kind: 'delivery', from: p.stops?.trim() || null, to: p.dest?.trim() || null, ...leg } : null;
  if ((r.code === 'stop_charges_excluded' || r.code === 'dest_words_differ') && p.at?.trim()) return { kind: 'charges', at: p.at.trim(), ...leg };
  // the stop has no name ("delivery not included", a limit with no place, "one lane is enough" with no place): the charges WHERE THE RATE STOPS, never the destination's own words
  if ((r.code === 'stop_charges_excluded' || r.code === 'dest_words_differ') && p.at_stop === '1') return { kind: 'charges', at: null, stop: true, ...leg };
  return null;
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
  const answered = a.has('destination:included') || a.has('destination:not_included');
  const missing = items.filter((i) => (i.ask ? !answered : !((a.has(i.component) || i.codes.every((c) => a.has(c.toLowerCase()))) && chargesCovered(i))));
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

/**
 * The statements of the quotation for the unpriced items: one per component, origin first, then one per charge whose quantity was not stated. A destination item with exact parts (round 5.0) states each
 * part (the charges at a place, the delivery from a place to a place); one without keeps the plain "Destination charges not included". Nothing priced (by the partner or by our tariff) is ever here.
 */
export const exclusionLines = (items: Array<{ component: Unpriced; charges?: UnpricedCharge[]; parts?: DestPart[] }>): Exclusion[] => items.flatMap((i): Exclusion[] => {
  if (i.component === 'charges') return (i.charges ?? []).map((c) => ({ component: 'charges' as const, code: 'charge_not_included' as const, label: c.label, section: c.section, ...(c.charge_type ? { charge_type: c.charge_type } : {}) }));
  if (i.component === 'destination' && i.parts?.length) {
    // the charges first, then the delivery (the order a customer reads the journey's end)
    const ordered = [...i.parts.filter((p) => p.kind === 'charges'), ...i.parts.filter((p) => p.kind === 'delivery')];
    return ordered.map((p): Exclusion => (p.kind === 'charges'
      ? { component: 'destination', code: 'not_included', ...(p.at ? { at: p.at } : {}), ...(!p.at && p.stop ? { at_stop: true as const } : {}), ...(p.leg ? { leg: p.leg } : {}) }
      : { component: 'destination', code: 'delivery_not_included', ...(p.from ? { from: p.from } : {}), ...(p.to ? { to: p.to } : {}), ...(p.leg ? { leg: p.leg } : {}) }));
  }
  return [{ component: i.component, code: 'not_included' as const }];
});

export const EXCLUSION_WORDS: Record<'origin' | 'destination', { en: string; ar: string }> = {
  origin: { en: 'Origin charges not included', ar: 'رسوم المنشأ غير مشمولة' },
  destination: { en: 'Destination charges not included', ar: 'رسوم الوجهة غير مشمولة' },
};
/** Round 5.0: the destination charges at a named place ({at}), as acknowledged ('unpriced') and as the quotation states them ('excluded'). */
export const DEST_AT_WORDS = {
  unpriced: { en: 'Destination charges at {at} are not priced', ar: 'رسوم الوجهة في {at} غير مسعّرة' },
  excluded: { en: 'Destination charges at {at} not included', ar: 'رسوم الوجهة في {at} غير مشمولة' },
} as const;
/** Round 5.0 (third W3 review): the charges where the rate stops when the stop has no name. */
export const DEST_STOP_WORDS = {
  unpriced: { en: 'Destination charges where the rate stops are not priced', ar: 'رسوم الوجهة حيث ينتهي السعر غير مسعّرة' },
  excluded: { en: 'Destination charges where the rate stops not included', ar: 'رسوم الوجهة حيث ينتهي السعر غير مشمولة' },
} as const;
/** Round 5.0: the delivery beyond where the rate stops ({from} the stop, {to} the destination). */
export const DELIVERY_WORDS = {
  unpriced: {
    fromTo: { en: 'Delivery from {from} to {to} is not priced', ar: 'التوصيل من {from} إلى {to} غير مسعّر' },
    to: { en: 'Delivery to {to} is not priced', ar: 'التوصيل إلى {to} غير مسعّر' },
    bare: { en: 'Delivery to the destination is not priced', ar: 'التوصيل إلى الوجهة غير مسعّر' },
  },
  excluded: {
    fromTo: { en: 'Delivery from {from} to {to} not included', ar: 'التوصيل من {from} إلى {to} غير مشمول' },
    to: { en: 'Delivery to {to} not included', ar: 'التوصيل إلى {to} غير مشمول' },
    bare: { en: 'Delivery to the destination not included', ar: 'التوصيل إلى الوجهة غير مشمول' },
  },
} as const;
/** The words of a charge stated as not included because its quantity was not stated ({label}: the charge-type name, ref_charge_type, when the type is known; the partner's own label only when it is not: namedExclusions). */
export const CHARGE_EXCLUSION_WORDS = { en: '{label} not included (its quantity was not stated)', ar: '{label} غير مشمولة (لم تُذكر كميتها)' } as const;
/** The line for one exclusion in a language. */
export const exclusionText = (e: Exclusion | { component: 'origin' | 'destination' }, lang: 'en' | 'ar'): string => {
  if (e.component === 'charges') return CHARGE_EXCLUSION_WORDS[lang].replace('{label}', (e as { label?: string }).label ?? '');
  const x = e as { code?: string; at?: string; from?: string; to?: string; leg?: string };
  if (e.component === 'destination' && x.code === 'delivery_not_included') return destPartText({ kind: 'delivery', from: x.from ?? null, to: x.to ?? null, ...(x.leg ? { leg: x.leg } : {}) }, lang, 'excluded');
  if (e.component === 'destination' && (x.at || x.leg || (x as { at_stop?: true }).at_stop)) return destPartText({ kind: 'charges', at: x.at ?? null, ...((x as { at_stop?: true }).at_stop ? { stop: true as const } : {}), ...(x.leg ? { leg: x.leg } : {}) }, lang, 'excluded');
  return EXCLUSION_WORDS[e.component][lang];
};

/**
 * The exclusions as the CUSTOMER reads them: a charge whose type is known (ref_charge_type) is named by the type's name, not by the partner's own label (which may be the partner's shorthand or
 * hold their wording); the label is kept only when no type is known ('other' counts as not known). `typeNames`: code -> name, from ref_charge_type.
 */
export const namedExclusions = (ex: Exclusion[], typeNames: ReadonlyMap<string, string>): Exclusion[] => ex.map((e) => {
  if (e.component !== 'charges' || !e.charge_type || e.charge_type === 'other') return e;
  const name = typeNames.get(e.charge_type);
  return name ? { ...e, label: name } : e;
});
