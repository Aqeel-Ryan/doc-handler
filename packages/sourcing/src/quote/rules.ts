import { parseAmount, parseLooseDate, round2 } from '@spot/intake';
import type { Mode, PartnerDecline, PartnerOptions, PartnerQuoteRead, QuoteUnit, ReplyMail } from '../contracts.ts';
import { AR_UNIT, PER_UNIT, STRONG_UNIT, unitOf } from './units.ts';
import { expiredWarning, readCharges, saidBasis } from './charges.ts';
import { coverageSaid, routingSaid } from './coverage.ts';
import { BARE_DOLLAR, CURRENCIES, CURRENCY_ALT, codeOk, normaliseCurrencyWords, toIso } from './currencies.ts';
import { chargeText, collapseSpaces, rulesTextRaw } from './text.ts';
import { DIRECT_WORDS, lineWith } from './ground.ts';

/** The rules' reading of a partner's reply: no model. What the model path checks against, and the whole reading when there is no model. */
export type RulesRead = PartnerQuoteRead | PartnerDecline | PartnerOptions | null;
export type RulesLane = { mode: Mode; equipment: Record<string, unknown> };

const DECLINE = /\b(unable to (?:offer|quote|assist|support)|cannot (?:offer|quote|assist|support)|can'?t (?:offer|quote)|not able to (?:offer|quote)|no (?:space|capacity|service|equipment)|fully booked|regret to|do not (?:cover|serve|handle) this|(?:will |shall |have to |must |would )?pass on (?:this|it|that)(?: one)?|not a lane we (?:serve|cover|handle|operate|offer)|unable to (?:provide|give) (?:a |any )?(?:rate|quote|price)|unfortunately,? (?:we )?(?:cannot|can'?t|are unable))\b|نعتذر|لا يمكننا (?:تقديم|عرض)|لا نستطيع (?:تقديم|عرض)|لا نخدم/i;

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const below1000 = (n: number): string => (n < 20 ? ONES[n]! : n < 100 ? `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}` : `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${below1000(n % 100)}` : ''}`);
/** A whole number below a million in English words ("three thousand seven hundred"), for the label that tells two readings of one figure apart. */
export const wordsOf = (n: number): string => (n < 1000 ? below1000(n) : `${below1000(Math.floor(n / 1000))} thousand${n % 1000 ? ` ${below1000(n % 1000)}` : ''}`);

/**
 * One price written as d.ddd ("USD 3.700 per container"): a dot and exactly three digits is 3.7 in some mails and 3,700 in others. Both readings are offered and NOTHING is taken; a
 * person picks (by entering the one they mean). A leading zero ("0.350 per kg") is a real decimal, not a thousands dot, and is not ambiguous.
 */
function ambiguousFigure(c: Cand & { token: string }): PartnerOptions {
  const [whole, frac] = c.token.split('.') as [string, string];
  const decimalWords = `${wordsOf(Number(whole))}${/[1-9]/.test(frac) ? ` point ${frac.replace(/0+$/, '').split('').map((d) => ONES[Number(d)]).join(' ')}` : ''}`;
  const thousands = Number(whole) * 1000 + Number(frac);
  const base = { currency: c.currency, unit: c.unit, ...(c.said ? { unit_said: c.said } : {}), evidence: c.line.trim().slice(0, 300) };
  return {
    kind: 'options', read_by: 'rules', reason: 'ambiguous_figure',
    why: `“${c.token}” is written with a dot and exactly three digits: it could be ${round2(c.amount)} or ${thousands.toLocaleString('en-US')}. Nothing was taken; pick the one the partner means.`,
    options: [
      { ...base, unit_amount: round2(Number(c.token)), label: `${c.token} (${decimalWords})` },
      { ...base, unit_amount: thousands, label: `${whole},${frac} (${wordsOf(thousands)})` },
    ],
  };
}

/** The transit time in days (the LONGER end of a range), from the partner's words: "transit 24 days", "direct sailing, 23 days", "23 days to destination", "ETA in 5 days", "مدة الشحن 25 يوم". */
function transitSaid(text: string): RegExpExecArray | null {
  const N = String.raw`(\d{1,3})\s*(?:(?:-|–|to)\s*(\d{1,3})\s*)?`;
  return /(?:transit(?:\s*time)?|t\/t|tt)[^\d\n]{0,15}(\d{1,3})\s*(?:(?:-|–|to)\s*(\d{1,3})\s*)?days?/i.exec(text)
    ?? /(\d{1,3})\s*(?:(?:-|–|to)\s*(\d{1,3})\s*)?days?\s*transit/i.exec(text)
    ?? new RegExp(String.raw`\b(?:direct|non-?stop)\s+(?:service|sailing|vessel|flight|truck|route|routing|transit|call)\s*[,:;-]?\s*(?:about|approx\.?|approximately|around|~)?\s*${N}days?\b`, 'i').exec(text)
    ?? new RegExp(String.raw`${N}days?\s+(?:to|until)\s+(?:destination|arrival|arrive|delivery|deliver|port|dest\b)`, 'i').exec(text)
    ?? new RegExp(String.raw`\b(?:eta|arriv(?:es|al|e)|delivery)\s*[:-]?\s*(?:in|within|after|about|approx\.?)\s*${N}days?\b`, 'i').exec(text)
    ?? new RegExp(String.raw`(?:مدة|زمن)\s+(?:ال)?(?:شحن|رحلة|نقل|عبور|توصيل|تسليم)[^\d\n]{0,12}${N}(?:يوم|أيام|ايام|days?)`).exec(text);
}

interface Cand { currency: string; amount: number; unit: QuoteUnit; said?: string; line: string; seg: string; stale: boolean; odd: boolean; token: string }
type Found = { currency: string; amount: number; unit: QuoteUnit; said?: string; /** The line of the mail the price was read from, when the rules know it. */ line?: string };

/** A currency and a figure, either order: "USD 1,450" or "1,450 USD". The groups are named so one pattern holds both. */
const PRICE = (k: string) => String.raw`(?:(?<c${k}>${CURRENCY_ALT}|US\$|${BARE_DOLLAR}|€|£)[ \t]*\$?[ \t]*(?<n${k}>\d[\d,.']*\d|\d)|(?<m${k}>\d[\d,.']*\d|\d)[ \t]*(?<d${k}>${CURRENCY_ALT})(?![A-Za-z]))`;
const priceOf = (g: Record<string, string | undefined>, k: string): { cur: string; n: string } | null => {
  const cur = g[`c${k}`] ?? g[`d${k}`]; const n = g[`n${k}`] ?? g[`m${k}`];
  return cur && n && codeOk(cur) ? { cur, n } : null;
};
const sameSize = (said: string | undefined, lane: RulesLane | null): boolean => {
  const want = typeof lane?.equipment.container_type === 'string' ? norm(lane.equipment.container_type) : null;
  const got = norm(said ?? '');
  return !want || !/^(20|40|45)/.test(got) || got === want || (got.length === 2 && want.startsWith(got));
};

/**
 * The unit written BEFORE the price, and a price for N containers:
 *  "rate per container: USD 1,450", "per 40HC rate is USD 1,450", "1 x 40HC = USD 1,450" (one container: per container);
 *  "total for 2 x 40HC USD 2,900", "USD 2,900 for 2 x 40HC", "2 x 40HC = USD 2,900" (a TOTAL: lump_sum for the shipment, said "total for 2 x 40HC");
 *  "USD 1,450 x 2 containers = USD 2,900" (the per-container price; the product must be the partner's own total);
 *  Arabic "سعر الحاوية الواحدة 1450 دولار", "للحاوية 1450 دولار", "حاوية 40 قدم بسعر 1450 دولار", "السعر لحاوية 40HC: 1450 دولار".
 * A rate sheet (rows for several sizes) is left to the table reader, and a row for another size than the lane's is not taken.
 */
function leadingUnit(text: string, lane: RulesLane | null): Cand[] {
  const out: Cand[] = [];
  const add = (line: string, p: { cur: string; n: string }, unit: QuoteUnit, said: string | undefined) => {
    const amount = parseAmount(p.n);
    if (amount) out.push({ currency: toIso(p.cur), amount, unit, said, line, seg: '', stale: false, odd: false, token: p.n });
  };
  const EN_LEAD = new RegExp(String.raw`(?:(?:rate|price|cost|freight|charge)s?\s+(?:per|/|for\s+each)\s*(?:(?:one|1|a|single)\s+)?(?<u>${STRONG_UNIT})\s*(?:(?:rate|price)\s*)?(?:is|are|=|:|-|–|@)?|(?:per|/|for\s+each)\s*(?:(?:one|1|a|single)\s+)?(?<u2>${STRONG_UNIT})\s*(?:(?:rate|price)\s*)?(?:is|are|=|:|-|–|@))\s*${PRICE('')}`, 'gi');
  // Round 3.4: "40HC rate - USD 3100 all in", "40HC rate: USD 1,450" (the size, then "rate", then the price; not after "2 x", which is a count): per container.
  const SIZE_RATE = new RegExp(String.raw`(?<![\d][ \t]*[x×][ \t]*)(?<![\w])(?<u>${STRONG_UNIT})[ \t]+(?:rate|price|freight|o\/f)[ \t]*(?:is|=|:|-|–|@)?[ \t]*${PRICE('')}`, 'gi');
  const AR_LEAD = new RegExp(String.raw`(?:(?:سعر|السعر|بسعر|لكل|لل|ل)\s*(?<a>${AR_UNIT})|(?<a2>${AR_UNIT})\s*(?:بسعر|سعرها|سعره|السعر))\s*(?:بسعر|هو|سعره|:|=|-|–)?\s*${PRICE('')}`, 'g');
  // N x SIZE then the price: N = 1 is one container; more than one is a total, only when the partner says "total" or "=".
  const N_FIRST = new RegExp(String.raw`(?<lead>total|sum|all-?in|overall)?[ \t:]*(?:(?:for|of)[ \t]*)?(?<k>\d{1,3})[ \t]*[x×][ \t]*(?<u>${STRONG_UNIT})[ \t]*(?<link>total|all-?in|=>|→|=|:|-|–|is|@)?[ \t]*${PRICE('')}`, 'gi');
  const N_AFTER = new RegExp(String.raw`${PRICE('')}[ \t]*(?:in total|total|all-?in|nett?)?[ \t]*(?:for|of)[ \t]*(?<k>\d{1,3})[ \t]*[x×][ \t]*(?<u>${STRONG_UNIT})`, 'gi');
  const TIMES = new RegExp(String.raw`${PRICE('1')}[ \t]*[x×][ \t]*(?<k>\d{1,3})[ \t]*(?:containers?|cntrs?|units?|(?:x[ \t]*)?${STRONG_UNIT})[ \t]*(?:=|=>|→|is)[ \t]*${PRICE('2')}`, 'gi');
  const say = (u: string) => saidBasis(u.replace(/^\s*1\s*[x×]\s*/i, '')) ?? 'container';
  for (const line of text.split('\n')) {
    for (const m of line.matchAll(TIMES)) {
      const g = m.groups!; const a = priceOf(g, '1'); const t = priceOf(g, '2');
      if (a && t && Math.abs(parseAmount(a.n)! * Number(g.k) - parseAmount(t.n)!) < 0.5) add(line, a, 'per_container', 'container');
    }
    if (out.length) continue;
    for (const m of line.matchAll(N_FIRST)) {
      const g = m.groups!; const p = priceOf(g, ''); if (!p) continue;
      const k = Number(g.k); const u = g.u!;
      if (k === 1) { if (sameSize(saidBasis(u), lane)) add(line, p, 'per_container', say(u)); }
      else if (g.lead || /^(=|=>|→)$/.test(g.link ?? '')) add(line, p, 'lump_sum', `total for ${k} x ${say(u)}`);
    }
    for (const m of line.matchAll(N_AFTER)) {
      const g = m.groups!; const p = priceOf(g, ''); if (!p) continue;
      const k = Number(g.k);
      if (k === 1) add(line, p, 'per_container', say(g.u!)); else add(line, p, 'lump_sum', `total for ${k} x ${say(g.u!)}`);
    }
    if (out.length) continue;
    for (const m of [...line.matchAll(EN_LEAD), ...line.matchAll(AR_LEAD)]) {
      const g = m.groups!; const p = priceOf(g, ''); const u = g.u ?? g.u2 ?? g.a ?? g.a2;
      if (!p || !u) continue;
      add(line, p, unitOf(u), saidBasis(u));
    }
    if (out.length) continue;
    for (const m of line.matchAll(SIZE_RATE)) {
      const g = m.groups!; const p = priceOf(g, ''); const u = g.u!;
      if (p && sameSize(saidBasis(u), lane)) add(line, p, 'per_container', say(u));
    }
  }
  // Rows for several sizes are a rate sheet: the table reader picks the lane's row.
  const rows = out.filter((c) => c.unit === 'per_container' && /^(20|40|45)/.test(norm(c.said ?? '')));
  if (new Set(rows.map((c) => norm(c.said ?? ''))).size > 1) return [];
  return out;
}

/**
 * Round 3.4: "1 450 AED per truck", "AED 1 450" (a space between the thousands, as much of Europe and the Gulf writes it) is 1450. Run on the text BEFORE its spaces are collapsed
 * (rulesTextRaw), so that the gap between the groups is exactly what the partner typed. Joined ONLY when:
 *  - each gap between the groups is ONE literal space, no-break space or thin space (never a tab, never two spaces: that is a column);
 *  - the figure stands right beside its currency;
 *  - before a currency that follows it ("1 450 AED"), the first group is not a count: not after a count word with any separator ("option 2 100 USD", "no. 3 450 USD", "2 x 1 450",
 *    "Pallets 4 120 USD", "Trucks: 3 450 USD"; "per truck 1 450 AED" is a unit, not a count), not after another figure, and not in a column (after a tab, a "|" or two spaces: "Trucks\t3 450 USD").
 * Where it is not joined the rules read the last group (450) and the cross-check with the model disagrees, so nothing is taken: never a wrong figure.
 */
const COUNT_WORDS = String.raw`option|opt|no|nr|item|line|row|qty|quantity|x|×|units?|pcs|pieces?|pkgs?|packages?|pallets?|plts?|trucks?|trailers?|vehicles?|loads?|containers?|cntrs?|ctrs?|boxes|box|cartons?|ctns?|crates?|drums?|bags?|rolls?|shipments?|teus?|feus?|bookings?|count|nos`;
export function joinSpacedThousands(text: string): string {
  const cur = `(?:${CURRENCY_ALT}|US\\$|${BARE_DOLLAR}|€|£)`;
  const notCount = String.raw`(?<!(?<!\bper[ \t]+|\/[ \t]*)\b(?:${COUNT_WORDS})\.?[ \t:=#|\-]*)(?<![#\d.,x×][ \t]?)(?<![\t|][ ]*)(?<! {2})`;
  const fig = String.raw`(\d{1,3})((?:[ \u00a0\u2009\u202f]\d{3})+)((?:[.,]\d{1,2})?)(?![\d.,]?\d)`;
  const join = (whole: string, groups: string, dec: string) => `${whole}${groups.replace(/[ \u00a0\u2009\u202f]/g, '')}${dec}`;
  return text
    .replace(new RegExp(String.raw`${notCount}\b${fig}(?=[ \t]*${cur})`, 'gi'), (_m, w: string, g: string, d: string) => join(w, g, d))
    .replace(new RegExp(String.raw`(${cur}[ \t]*\$?[ \t]*)${fig}`, 'gi'), (_m, c: string, w: string, g: string, d: string) => `${c}${join(w, g, d)}`);
}

export function heuristicQuote(mail: ReplyMail, today: Date, lane: RulesLane | null): RulesRead {
  // the spaced thousands are joined on the text as typed (a tab or two spaces between figures is a column), then the spaces collapsed and the currency words read again on that text
  const text = normaliseCurrencyWords(collapseSpaces(joinSpacedThousands(normaliseCurrencyWords(rulesTextRaw(mail)))));
  const cur = `(${CURRENCY_ALT}|US\\$|${BARE_DOLLAR}|€|£)`;
  const num = String.raw`(\d[\d,.']*\d|\d)`;
  let found: Found | null = null;
  let options: PartnerOptions['options'] | null = null;
  let priceNote: string | null = null;
  let priceUncertain = false;
  const extras = readCharges(chargeText(mail));
  // What the charge reader placed under origin, destination or other local charges is not the freight, whatever its line looks like.
  const notFreight = new Set(extras.charges.filter((c) => c.section !== 'freight').map((c) => `${c.currency}|${c.amount}`));
  // "USD 1,850 per 40HC", "$1850/cbm", "1,850 USD per container". EVERY price on a line is looked at with the words just before it, so
  // "O/F USD 1850/40HC + THC USD 180" is the freight and not the THC; a minimum, an expired earlier rate and a local charge are not the price.
  const reA = new RegExp(`${cur}[ \\t]*\\$?[ \\t]*${num}${PER_UNIT}`, 'gi');   // "CAD $1,450": the code, then its own sign
  const reB = new RegExp(`${num}[ \\t]*${cur}(?![A-Za-z])${PER_UNIT}`, 'gi');
  const LOCAL = /\b(local|origin chg|dest(?:ination)?\s*(?:chg|charges?)|thc|d\/o|cfs|handling|customs clearance|documentation|doc fee|doc|dthc|othc|waiting|detention|demurrage|storage)\b/i;
  const TOTALISH = /=>|→|\ball-?in(?:clusive)?\b|\btotal\b|\bttl\b|\bnett?\b|\bsum\b|\bgrand\b/i;
  const PART = /\b(o\/f|ocean freight|air freight|freight|baf|caf|lss|pss|ebs|surcharge|bunker)\b/i;
  const STALE = /\b(previous(?:ly)?|old|expired|earlier|former|was|last (?:time|quote|rate|month|week))\b/i;
  const ON_TOP = /\b(?:subj(?:ect)?\.? to\b[^\d\n]{0,60}$|(?:plus|additional|extra|on top)\b[^\d\n]{0,25}$)|\+\s*(?:\w+\s){0,2}$/i;
  const onTop: string[] = [];
  const collect = (src: string): Cand[] => {
  const cands: Cand[] = [];
  onTop.length = 0;
  for (const line of src.split('\n')) {
    const ms = [...[...line.matchAll(reA)].map((m) => ({ i: m.index!, len: m[0].length, c: m[1]!, n: m[2]!, u: m[3] ?? m[4]! })), ...[...line.matchAll(reB)].map((m) => ({ i: m.index!, len: m[0].length, c: m[2]!, n: m[1]!, u: m[3] ?? m[4]! }))].filter((m) => codeOk(m.c)).sort((a, b) => a.i - b.i);
    let prevEnd = 0;
    for (const m of ms) {
      if (m.i < prevEnd) continue;
      const seg = line.slice(prevEnd, m.i);
      prevEnd = m.i + m.len;
      const amount = parseAmount(m.n);
      if (!amount) continue;
      const currency = toIso(m.c);
      const label = (seg.replace(/[\s:;,(=>→\-–@+]+$/g, '').split(/[:;(,+]|\.\s/).pop() ?? '').trim();
      if (LOCAL.test(label || seg) || notFreight.has(`${currency}|${round2(amount)}`)) continue;
      if (/\bmin(?:imum)?\.?(?: charge| freight)?\s*:?\s*$/i.test(seg)) continue;
      if (ON_TOP.test(seg) && /\b(pss|gri|ebs|lss|baf|caf|surcharge|bunker|war risk|congestion)\b/i.test(seg)) { onTop.push(`${label || 'Surcharge'} ${currency} ${amount} on top of the rate`); continue; }
      cands.push({ currency, amount, unit: unitOf(m.u), said: saidBasis(m.u), line, seg, stale: STALE.test(seg) && !/\b(new|revised|now|same as|still)\b/i.test(seg), odd: /^[1-9]\d{0,2}\.\d{3}$/.test(m.n), token: m.n });
    }
  }
  return cands;
  };
  let cands = collect(text);
  // Nothing found with a "per ..." after the price: the unit written BEFORE it ("rate per container: USD 1,450", "سعر الحاوية الواحدة 1450 دولار") and a total for N containers.
  if (!cands.length) cands = leadingUnit(text, lane);
  // A bare figure with its unit ("1450 per 40HC" under "Rates in USD"): the one currency the mail names is the currency.
  if (!cands.length) {
    const named = new RegExp(CURRENCY_ALT).exec(text)?.[0];
    if (named && codeOk(named)) {
      const bare = text.replace(new RegExp(String.raw`(?<![\d.,'A-Za-z$€£])(\d{3,}(?:[.,]\d{3})*(?:\.\d{1,2})?)(?=[ \t]*(?:/|p\s*/|per\b)\s*(?:(?:one|1|a|single)\s+)?(?:${STRONG_UNIT}))`, 'gi'), (_m, n: string) => `${named} ${n}`);
      if (bare !== text) cands = collect(bare);
    }
  }
  const live = cands.some((c) => !c.stale) ? cands.filter((c) => !c.stale) : cands;
  if (live.length) {
    const totalish = live.find((c) => TOTALISH.test(c.seg)) ?? live.find((c) => TOTALISH.test(c.line));
    const distinct = new Set(live.map((c) => `${c.currency}${c.amount}${c.unit}`));
    let pick: Cand | null = null;
    if (totalish) pick = totalish;
    else if (distinct.size === 1) pick = live[0]!;
    else if (live.every((c) => c.currency === live[0]!.currency && c.unit === live[0]!.unit && PART.test(c.seg || c.line))) {
      found = { currency: live[0]!.currency, unit: live[0]!.unit, said: live[0]!.said, amount: round2(live.reduce((t, c) => t + c.amount, 0)), line: live.map((c) => c.line.trim()).join(' | ') };
      priceNote = `Added up the parts the mail lists (${live.map((c) => c.amount).join(' + ')}): check the total.`; priceUncertain = true;
    } else {
      // Several different prices that are neither parts of one rate nor a total: options. Nothing is taken; a person chooses.
      const seen = new Set<string>();
      options = live.filter((c) => { const k = `${c.currency}${c.amount}${c.unit}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8)
        .map((c) => ({ currency: c.currency, unit_amount: c.amount, unit: c.unit, ...(c.said ? { unit_said: c.said } : {}), label: c.line.trim().slice(0, 140) }));
    }
    if (pick) {
      found = pick;
      // "3.700": three thousand seven hundred (as written in much of Europe) or 3.7? Not guessed silently.
      if (pick.odd) return ambiguousFigure(pick);
    }
  }
  if (onTop.length) priceNote = [priceNote, `${onTop.join('; ')}.`].filter(Boolean).join(' ');
  if (options) return { kind: 'options', options, read_by: 'rules' };
  if (!found) {
    // A lump sum: "total USD 3,700", "all-in 3700 USD", "rate: USD 3,700", "QAR 850 all inclusive"
    const l = new RegExp(String.raw`(?:total|all-?in|lump\s*sum|rate|offer|quote|price)[^\d\n$€£]{0,20}${cur}[ \t]*\$?[ \t]*${num}`, 'i').exec(text)
      ?? new RegExp(String.raw`(?:total|all-?in|lump\s*sum|rate|offer|quote|price)[^\d\n$€£]{0,20}${num}[ \t]*${cur}(?![A-Za-z])`, 'i').exec(text)
      ?? new RegExp(String.raw`${cur}[ \t]*\$?[ \t]*${num}[^\d\n]{0,15}(?:all[- ]?in(?:clusive)?|total|lump\s*sum|nett?)\b`, 'i').exec(text)
      ?? new RegExp(String.raw`${num}[ \t]*${cur}(?![A-Za-z])[^\d\n]{0,15}(?:all[- ]?in(?:clusive)?|total|lump\s*sum|nett?)\b`, 'i').exec(text);
    if (l) {
      const isCur = (s: string) => CURRENCIES.concat(['US$', '$', '€', '£']).some((c) => c.toLowerCase() === s.toLowerCase());
      const [curTok, amtTok] = isCur(l[1]!) ? [l[1]!, l[2]!] : [l[2]!, l[1]!];
      const n = parseAmount(amtTok);
      if (n && n >= 50 && codeOk(curTok) && !notFreight.has(`${toIso(curTok)}|${round2(n)}`)) found = { currency: toIso(curTok), amount: n, unit: 'lump_sum', line: l[0].trim() }; // a freight total is never under 50
    }
  }
  // A rate sheet: a table with one row per container size (or an LCL rate per cbm), the currency in a heading.
  let confidence: PartnerQuoteRead['confidence'] = 'likely';
  if (found && priceUncertain) confidence = 'unsure';
  if (!found) {
    const t = tableRate(text, lane);
    if (t) { found = t; confidence = 'unsure'; }
  }
  if (!found) return DECLINE.test(text) ? { kind: 'declined', reason: DECLINE.exec(text)?.[0] ?? null, read_by: 'rules' } : null;

  // "30-32 days": the LONGER end is kept, because the transit time is used to check the customer's deadline.
  const transit = transitSaid(text);
  const D = String.raw`((?:end|eom)(?: of)?\s+[A-Za-z]{3,9}(?:,?\s+\d{4})?|\d{1,2}[\s/.-]+[A-Za-z]{3,9}\.?[\s/.,-]+(?:\d{4}|\d{2}(?![:\d]))|\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}(?:,?\s+\d{4})?|[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?)`;
  const dtm = (re: RegExp): { d: string | null; said: string | null } => { const m = re.exec(text); return m ? { d: parseLooseDate(m[1]!, today), said: m[0].trim() } : { d: null, said: null }; };
  // "Carrier: ONE" says it outright; the others are a fallback. A quotation as a PDF or Word table has no colon: a label at the start of a line, then the value (starting with a capital or a
  // digit, so "Carrier will confirm" is not read as a carrier). The text has its runs of spaces already collapsed, so a space is all that is left between label and value.
  const carrier = /\bcarrier\s*[:-]\s*([A-Za-z0-9 &./-]{2,40})/i.exec(text) ?? /(?:line|vessel|service)\s*[:-]\s*([A-Za-z0-9 &./-]{2,40})/i.exec(text)
    ?? /^[ \t]*(?:[Cc]arrier|CARRIER|[Ss]hipping [Ll]ine|[Oo]cean [Cc]arrier|[Aa]irline)[ \t]+([A-Z0-9][A-Za-z0-9 &./-]{1,39})/m.exec(text); // no i flag: the value must really start with a capital or a digit
  const route = routingSaid(text);
  const validity = dtm(new RegExp(String.raw`(?:valid(?:ity)?|good|ساري(?:\s+المفعول)?|صالح)\s*[:-]?\s*(?:until|till|through|to|thru|حتى|لغاية|إلى)?\s*${D}`, 'i'));
  const validUntil = validity.d;
  const etdM = dtm(new RegExp(String.raw`(?:etd|sailing|sails|departure|departs|vessel departs)[^.\n\d]{0,25}${D}`, 'i'));
  const coverage = coverageSaid(text);
  const lineOf = (needle: string | null | undefined): string | null => (needle ? text.split('\n').map((l) => l.trim()).find((l) => l.includes(needle)) ?? null : null);
  // The sentence behind each value, when the rules know it (the rules' own matched words or the line they sit on). Absent = the rules cannot say.
  const evidence: Record<string, string> = {};
  const put = (k: string, v: string | null | undefined) => { if (v) evidence[k] = v.replace(/\s+/g, ' ').trim().slice(0, 400); };
  put('price', found.line); put('currency', found.line); put('unit', found.line);
  put('transit', transit ? lineOf(transit[0]) ?? transit[0] : null); put('validity', validity.said); put('etd', etdM.said);
  put('carrier', carrier ? lineOf(carrier[0].trim()) ?? carrier[0] : null);
  put('routing', route ? (route.via_port ? lineOf(route.via_port) : lineWith(text, DIRECT_WORDS)) : null); put('via', route?.via_port ? lineOf(route.via_port) : null);
  put('coverage', coverage?.text);
  return {
    kind: 'quote', currency: found.currency, unit_amount: found.amount, unit: found.unit, ...(found.said ? { unit_said: found.said } : {}),
    transit_days: transit ? Math.max(+transit[1]!, +(transit[2] ?? 0)) : null,
    etd: etdM.d,
    valid_until: validUntil,
    carrier: carrier ? carrier[1]!.trim().replace(/\s+/g, ' ') : null, notes: conditionsOf(text, priceNote ?? (confidence === 'unsure' ? 'Read from a rate sheet: check the price against the attachment.' : null)),
    routing: route?.routing ?? null, via_port: route?.via_port ?? null, coverage,
    charges: extras.charges, charge_notes: extras.charge_notes, warnings: [...(validUntil && expiredWarning(validUntil, today) ? [expiredWarning(validUntil, today)!] : []), ...extras.warnings],
    confidence, read_by: 'rules', evidence,
  };
}

/** The conditions a rate comes with (what is not included, subject-to clauses, packing limits), kept as the partner wrote them, for a person to read. */
function conditionsOf(text: string, lead: string | null): string | null {
  const COND = /\b(subj(?:ect)? to|not incl|excl|origin local|local chg|dest(?:ination)? chg|palleti[sz]ed|max(?:imum)? \d|must be|min(?:imum)? \d|non[- ]?dg|dg\b|space|surcharge)/i;
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.length > 3 && l.length < 200 && COND.test(l) && !/^cargo\b/i.test(l) && !/=>|→/.test(l) && !new RegExp(`(?<![A-Za-z])(?:${CURRENCIES.join('|')})(?![A-Za-z]) ?\\d|\\$ ?\\d`).test(l) && !/\b(?:charges?|chgs?)\b[^.]{0,60}$/i.test(l.replace(/not incl.*$/i, '')));
  const out = [lead, ...lines].filter(Boolean).join(' · ');
  return out ? out.slice(0, 500) : null;
}

const norm = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, '').replace('HQ', 'HC');

/**
 * Reads a rate table: lines such as "40HC   2,200", "40' HC: USD 2200", "LCL per cbm 85". Picks the row for the container type
 * the lane asked for; a lump of rows with no container type is not guessed at. The currency is the first one named anywhere on the sheet.
 */
function tableRate(text: string, lane: RulesLane | null): Found | null {
  const cur = new RegExp(`(${CURRENCY_ALT})|(US\\$|${BARE_DOLLAR}|€|£)`, 'i').exec(text);
  if (!cur || !codeOk(cur[1] ?? 'USD')) return null;
  const currency = cur[2] ? toIso(cur[2]) : toIso(cur[1]!);
  const num = /(\d{1,3}(?:[,.]\d{3})+(?:[.,]\d{1,2})?|\d{2,6}(?:[.,]\d{1,2})?)/;
  const containerType = typeof lane?.equipment.container_type === 'string' ? lane.equipment.container_type : null;
  if (lane?.mode === 'LCL') {
    for (const line of text.split('\n')) {
      if (!/\b(lcl|cbm|cubic|w\/m|m3)\b/i.test(line)) continue;
      const m = num.exec(line.replace(/\b\d+\s*(days?|kg|kgs)\b/gi, ''));
      const n = m ? parseAmount(m[1]!) : null;
      if (n && n >= 5 && n < 2000) return { currency, amount: n, unit: 'per_cbm' };
    }
  }
  if (lane?.mode === 'FCL' && containerType) {
    const want = norm(containerType);
    for (const line of text.split('\n')) {
      const row = /\b(20|40|45)\s*['’]?\s*(GP|DC|HC|HQ|FT|STD|DRY)?\b/i.exec(line);
      if (!row) continue;
      const type = norm(`${row[1]}${row[2] ?? ''}`);
      const sameSize = type.startsWith(want.slice(0, 2));
      if (!(type === want || (sameSize && (!row[2] || /^(GP|DC|STD|DRY|FT)$/i.test(row[2]) && /GP|DC/.test(want))))) continue;
      const rest = line.slice((row.index ?? 0) + row[0].length);
      const m = num.exec(rest);
      const n = m ? parseAmount(m[1]!) : null;
      if (n && n >= 100) return { currency, amount: n, unit: 'per_container' };
    }
  }
  return null;
}
