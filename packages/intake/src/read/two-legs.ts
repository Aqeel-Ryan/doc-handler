import type { PortResolver } from '@spot/kernel';
import { placeAfter, resolvePlace } from './route.ts';
import type { Equipment, Mode, ReadPlace } from './types.ts';

/**
 * Decision 7 (15 Dec 2026): when the customer's own words state both legs plainly ("by sea to Jebel Ali and then truck it to our yard in Doha"), Spot makes both lanes itself. Text rules only.
 * "Plainly" is narrow on purpose: a sea or air leg with a port or airport it ends at, then a road leg with a place it ends at, both places known, no "or / if / maybe / not" in the sentence, one such statement only.
 * Anything less stays ONE lane and a person is asked (the second-lane review).
 */
export interface TwoLegs {
  /** The road words are about collecting the cargo, or about the truck itself: there is no second leg to ask about. */
  notOnward?: boolean;
  /** The customer's words about a road leg, when they were seen: with no `second` lane a person is asked. */
  seen?: string;
  /** Why the road leg is a full or a part load, when the mail's container did not settle it. */
  loadReason?: string;
  /** Where the sea or air leg ends: lane 1's destination. Set whenever that leg is plain, even when the road leg is not. */
  hub: ReadPlace | null;
  second: { mode: Mode; origin: ReadPlace; destination: ReadPlace; equipment: Equipment } | null;
}

const NONE: TwoLegs = { hub: null, second: null };
const SEA = /by\s+sea|sea\s*freight|ocean|vessel|بحرا|بحري/i;
const AIR = /by\s+air|air\s*freight|airfreight|air\s+cargo|by\s+plane|\bfly\b|\bflown\b|بالجو|جوا|جوي/i;
const LCL_WORDS = /\bLCL\b|groupage|part\s+container|consolidat/i;
/** A full trailer takes about 22 t, 80 cbm or 33 pallets. From about half of that a shipment is usually priced as a whole truck. */
const TRUCK = { kg: 22_000, cbm: 80, pallets: 33 };
const FULL_FROM = { kg: 10_000, cbm: 40, pallets: 15 };
const ROAD = String.raw`(?:by\s+(?:truck|road|land)|truck(?:ing|ed)?|road\s+(?:freight|transport(?:ation)?|leg)|over\s*land|overland|land\s+(?:freight|transport)|haulage|lorry|برا|بالشاحنة)`;
/** What joins the two legs: "then", "onward", "from there", "where it will be", "+", or a plain "and" / "," with the road words close behind. */
const LINK = new RegExp(String.raw`\s*(?:,\s*)?(?:\b(?:and\s+then|then|followed\s+by|after\s+that|afterwards|onwards?|(?:and\s+)?from\s+there|where\s+(?:it|they)\s+(?:will|is\s+to|are\s+to)\s+be)\b|ثم|(?:\band\b|,|\+|&)(?=\s*(?:\S+\s+){0,3}?${ROAD}))\s*`, 'i');
/** A sentence that only carries on from the one before it: "From there, truck it to Riyadh." */
const CARRIES_ON = /^\s*(?:and\s+)?(?:from\s+there|then|after\s+that|afterwards|onwards?)\b/i;
const HEDGE = /\b(?:or|if|maybe|perhaps|possibly|either|optional(?:ly)?|might|instead|unless|not|no|whether)\b|\bأو\b|إذا/i;
/** Said anywhere in the mail: the customer is offering another way, so the legs are not settled. */
const OTHER_WAY = /\balternative(?:ly)?\b|\boption\s*(?:\d|[ab]\b)|\beither\b|\binstead\b|\bmay\s+(?:consider|look|prefer|want)\b|\balso\s+(?:quote|price|give)\b|\bdirect\s+(?:by\s+)?(?:truck|road|air|sea)\b/i;
/** A reason for the plan, set off by a comma ("As there is no direct vessel, ..."): it explains, it does not hedge. */
const REASON_FIRST = /\b(?:as|because|since|due\s+to)\b[^,]{0,80},/gi;
/** What follows these words explains the plan and is not part of the leg ("as there is no vessel to Hamad"). */
const REASON = /\s*(?:,\s*)?\b(?:as|because|since|but|so\s+that|while|due\s+to)\b/i;

const sentencesOf = (raw: string): string[] => {
  const out: string[] = [];
  for (const s of raw.replace(/\n\s*\n/g, '. ').replace(/\s+/g, ' ').split(/[.;!?؟]+/)) {
    if (CARRIES_ON.test(s) && out.length) out[out.length - 1] += ` ${s.trim()}`; else out.push(s);
  }
  return out;
};

/** Road words that are NOT an onward leg: collecting the cargo before the main leg (an origin charge), or a note about the truck itself. */
const NOT_ONWARD = /\b(?:our|my|their)\s+own\s+(?:trucks?|transport|trucking|haulage|lorr(?:y|ies))|\bourselves\b|\bwe(?:'ll|\s+will|\s+shall|\s+can)?\s+(?:arrange|handle|organi[sz]e|take\s+care\s+of)\b|\b(?:consignee|buyer|customer|client)\s+(?:will\s+|to\s+)?(?:arrange|handle|organi[sz]e)|\bat\s+(?:our|the\s+consignee's|the\s+buyer's)\s+(?:own\s+)?(?:cost|expense)\b|pick[- ]?up|\bcollect(?:ion|ed)?\b|pre-?carriage|\bfrom\s+(?:our|the|my)\s+(?:factory|warehouse|supplier|site|yard|plant|store|premises)|\bto\s+the\s+port\b|truck(?:ing)?\s+(?:loading|access|type|size)|side[- ]?load/i;

/** The road words come after the link, close behind it: the statement that there is a road leg at all. */
function roadStatement(sentence: string): { before: string; after: string; evidence: string } | null {
  const link = new RegExp(LINK.source, 'gi');
  for (const m of sentence.matchAll(link)) {
    const before = sentence.slice(0, m.index).replace(REASON_FIRST, ' '), after = sentence.slice(m.index! + m[0].length).split(REASON)[0]!;
    const road = new RegExp(ROAD, 'i').exec(after);
    // the link itself may hold the road words' lead-in ("where it will be"): they must still follow within a few words
    if (road && road.index <= 30 && !NOT_ONWARD.test(after)) return { before, after, evidence: sentence.trim().slice(0, 200) };
  }
  return null;
}

const BOXES = /\d\s*[x×*]\s*(?:20|40|45)(?!\d)|(?<!\d)(?:20|40|45)\s*(?:['’]|ft\b|gp\b|hc\b|hq\b)|\bFCL\b|container|حاوية/i;

/**
 * How the FIRST leg of a two-leg mail goes. "1x40HC ... and truck to Doha" names a truck, but the box goes by sea first: without this the whole mail reads as a road job and its containers are not read.
 * Null when the mail has no road leg after another one, or nothing says how the first leg goes.
 */
export function firstLegFamily(raw: string): 'sea' | 'air' | null {
  const s = sentencesOf(raw).map(roadStatement).find((x) => x !== null && !new RegExp(ROAD, 'i').test(x.before));
  if (!s) return null;
  if (AIR.test(s.before)) return 'air';
  return SEA.test(s.before) || BOXES.test(raw) || LCL_WORDS.test(raw) ? 'sea' : null;
}

const known = (r: PortResolver, text: string, mode: Mode): (ReadPlace & { status: 'known' }) | null => {
  if (!text) return null;
  const p = resolvePlace(r, text, mode);
  return p.status === 'known' ? p : null;
};

export interface TwoLegsInput {
  resolver: PortResolver; mode: Mode | null; origin: ReadPlace; destination: ReadPlace; equipment: Equipment;
  weightKg?: number | null; volumeCbm?: number | null; pallets?: number | null; reefer?: boolean; outOfGauge?: boolean;
}

/**
 * Full or part truck load for cargo that is not a full container (air or part container, then road). The customer's own words win; then cargo that cannot share a truck (temperature controlled,
 * out of gauge); then the size. Null when nothing says: a person decides.
 */
function roadLoad(text: string, o: TwoLegsInput): { mode: 'FTL' | 'LTL'; equipment: Equipment; why: string } | null {
  const kg = o.weightKg || 0, cbm = o.volumeCbm || 0, pallets = o.pallets || 0;
  const size = [kg ? `${kg.toLocaleString('en-US')} kg` : '', cbm ? `${cbm} cbm` : '', pallets ? `${pallets} pallets` : ''].filter(Boolean).join(', ');
  const trucks = size ? Math.max(1, Math.ceil(kg / TRUCK.kg), Math.ceil(cbm / TRUCK.cbm), Math.ceil(pallets / TRUCK.pallets)) : null;
  const full = (why: string) => ({ mode: 'FTL' as const, equipment: { ...(trucks ? { trucks } : {}), ...(o.reefer ? { truck_type: 'reefer' } : {}) }, why: `Lane 2 is a full truck load: ${why}.` });
  const part = (why: string) => ({ mode: 'LTL' as const, equipment: { ...(kg ? { kg } : {}), ...(cbm ? { cbm } : {}), ...(pallets ? { pallets } : {}) }, why: `Lane 2 is a part truck load: ${why}.` });
  if (/(?<!\b(?:not|no)\s+(?:a\s+|need\s+(?:a\s+)?)?)(?:\b(?:full\s+truck(?:\s*load)?|FTL|dedicated\s+truck)\b|شاحنة كاملة)/i.test(text)) return full('the customer asks for a full truck');
  if (/\b(?:part(?:ial)?\s+(?:truck\s*)?load|LTL|groupage\s+(?:truck|road))\b|حمولة جزئية/i.test(text)) return part('the customer asks for a part load');
  if (o.reefer) return full('temperature-controlled cargo needs its own truck');
  if (o.outOfGauge) return full('out-of-gauge cargo cannot share a truck');
  if (!size) return null;
  return kg >= FULL_FROM.kg || cbm >= FULL_FROM.cbm || pallets >= FULL_FROM.pallets ? full(`${size} takes most of a truck`) : part(`${size} is well under a full truck`);
}

/** One truck for each 40' or 45' box. Two 20' boxes share a truck when the weight is known and allows it. */
function boxTrucks(o: TwoLegsInput): { equipment: Equipment; why: string | null } {
  const n = o.equipment.count;
  if (!n) return { equipment: {}, why: null };
  const twenty = /^20/.test(o.equipment.container_type ?? '');
  const share = twenty && n > 1 && !!o.weightKg && (o.weightKg / n) * 2 <= TRUCK.kg;
  return { equipment: { trucks: share ? Math.ceil(n / 2) : n }, why: share ? `Lane 2 has ${Math.ceil(n / 2)} trucks for ${n} 20-foot containers: two fit on a truck at this weight.` : null };
}

export function readTwoLegs(raw: string, o: TwoLegsInput): TwoLegs {
  if (o.mode !== 'FCL' && o.mode !== 'LCL' && o.mode !== 'AIR') return NONE;
  const statements = sentencesOf(raw).map(roadStatement).filter((x) => x !== null);
  // a road leg that comes FIRST (pick-up to the port) is not this: the words before the link must not be road words
  const onward = statements.filter((s) => !new RegExp(ROAD, 'i').test(s.before));
  if (!onward.length) return NOT_ONWARD.test(raw) ? { ...NONE, notOnward: true } : NONE;
  const unsure: TwoLegs = { hub: null, second: null, seen: onward[0]!.evidence };
  if (OTHER_WAY.test(raw)) return unsure;
  const found: Array<{ hub: ReadPlace & { status: 'known' }; end: ReadPlace & { status: 'known' } | null }> = [];
  for (const { before, after } of onward) {
    if ((o.mode === 'AIR') !== AIR.test(before) || HEDGE.test(`${before} ${after}`)) continue;
    if (roadStatement(after.replace(/^[\s,]+/, ''))) return unsure;   // a third leg: two lanes at most, a person lays them out
    // the port the first leg ends at: the last "to X" before the link, else the destination the mail gives ("Shanghai - Jebel Ali by sea, then ...")
    const tos = [...before.matchAll(/\b(?:to|إلى)\s+/gi)].map((m) => before.slice(m.index! + m[0].length));
    const hubText = tos.map((t) => placeAfter(t, o.resolver)).filter((t) => known(o.resolver, t, o.mode!)).pop();
    const hub = hubText ? known(o.resolver, hubText, o.mode) : null;
    if (!hub) continue;
    const ends = [...after.matchAll(/\b(?:to|in|at)\s+/gi)].map((m) => known(o.resolver, placeAfter(after.slice(m.index! + m[0].length), o.resolver), 'FTL')).filter((p) => p !== null);
    // the place the road leg names; else the destination the mail gives for the whole movement. Two that disagree: not plain.
    const named = ends.filter((p) => p.code !== hub.code).at(-1) ?? null;
    const whole = o.destination.status === 'known' && o.destination.code !== hub.code ? o.destination : null;
    const end = named && whole && named.code !== whole.code ? null : (named ?? whole);
    found.push({ hub, end });
  }
  const first = found[0];
  if (!first || found.some((f) => f.hub.code !== first.hub.code || f.end?.code !== first.end?.code)) return unsure;
  if (o.origin.status !== 'known' || o.origin.code === first.hub.code) return unsure;
  if (!first.end) return { ...unsure, hub: first.hub };

  // the same cargo goes on by road. A full container is a full truck; anything else goes by its weight and material.
  const road = o.mode === 'FCL'
    ? { mode: 'FTL' as const, ...boxTrucks(o) }
    : roadLoad(raw, o);
  if (!road) return unsure;   // the road end is known but not the load: lane 1 stays as read (its destination is the journey's end), a person is asked
  return { hub: first.hub, second: { mode: road.mode, origin: first.hub, destination: first.end, equipment: road.equipment }, ...(road.why ? { loadReason: road.why } : {}) };
}
