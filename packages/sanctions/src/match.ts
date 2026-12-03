/**
 * Name matching for sanctions screening, Arabic and English. Pure; no database.
 *
 * What it does, in order:
 *   1. normalises a name: lower case, Arabic diacritics and tatweel removed, alef/ya/ta-marbuta variants unified, digits unified, punctuation dropped;
 *   2. drops words that carry no identity: company forms (LLC, W.L.L., شركة...), the article "al/el/ال", and "bin/ibn/bint" style links;
 *   3. compares word by word, in any order, on two levels: the spelling itself (same script), and a CONSONANT SKELETON (Arabic and Latin names both reduced to
 *      their consonants, with the usual transliteration variants merged: kh/خ, sh/ش, th/ث, q/ق ...), so "محمد الراشد" meets "Mohammed Al Rashid";
 *   4. scores the whole name 0..1 (a Dice-style score over the words, so extra or missing words cost, and a one-word name must match almost exactly).
 * It is a screening aid: it finds candidates for a person to decide. It never says a party IS a listed one, and it errs towards showing a candidate.
 */

const AR_DIACRITICS = /[ً-ٰٟۖ-ۭ]/g;
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const IR_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function normalizeName(input: string): string {
  let s = input.normalize('NFKC').toLowerCase();
  s = s.replace(AR_DIACRITICS, '').replace(/ـ/g, '');
  s = s.replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/[ڤ]/g, 'ف').replace(/[پ]/g, 'ب').replace(/[چ]/g, 'ج').replace(/[گ]/g, 'ك').replace(/ک/g, 'ك').replace(/ی/g, 'ي');
  s = s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d))).replace(/[۰-۹]/g, (d) => String(IR_DIGITS.indexOf(d)));
  s = s.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC'); // é, ü ...
  s = s.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

/** Legal forms and generic words that say what kind of business, not which one. Dropped on both sides, so a list entry with them still matches a party without. */
const GENERIC = new Set([
  'llc', 'wll', 'w l l', 'ltd', 'limited', 'inc', 'incorporated', 'corp', 'corporation', 'co', 'company', 'plc', 'fze', 'fzco', 'fzc', 'sarl', 'gmbh', 'jsc', 'pjsc', 'sa', 'ag', 'bv', 'pte', 'est', 'establishment', 'group', 'holding', 'holdings', 'international', 'intl', 'general', 'trading', 'trade', 'and', 'the', 'of',
  'شركه', 'مؤسسه', 'موسسه', 'ذ', 'م', 'مجموعه', 'القابضه', 'القابضة', 'للتجاره', 'التجاريه', 'التجارية', 'تجاره', 'العالميه', 'العامه', 'المحدوده', 'محدوده', 'و',
]);
const LINKS = new Set(['bin', 'ibn', 'ben', 'bint', 'binti', 'abu', 'abo', 'ابن', 'بن', 'بنت', 'ابو', 'أبو']);
const stripArticle = (t: string): string => {
  if (/^al[a-z]{3,}$/.test(t)) return t.slice(2); // "alrashid" written together
  if (/^el[a-z]{3,}$/.test(t)) return t.slice(2);
  if (/^ال.{3,}$/.test(t)) return t.slice(2);
  return t;
};


/** Jaro-Winkler similarity, 0..1 (prefix scale 0.1, up to four characters of common prefix). */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return a.length ? 1 : 0;
  if (!a.length || !b.length) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array<boolean>(a.length).fill(false), bm = new Array<boolean>(b.length).fill(false);
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - range), hi = Math.min(b.length - 1, i + range);
    for (let j = lo; j <= hi; j++) if (!bm[j] && a[i] === b[j]) { am[i] = bm[j] = true; m++; break; }
  }
  if (!m) return 0;
  let t = 0, k = 0;
  for (let i = 0; i < a.length; i++) if (am[i]) { while (!bm[k]) k++; if (a[i] !== b[k]) t++; k++; }
  const jaro = (m / a.length + m / b.length + (m - t / 2) / m) / 3;
  let l = 0;
  while (l < 4 && l < a.length && l < b.length && a[l] === b[l]) l++;
  return jaro + l * 0.1 * (1 - jaro);
}

export interface Token { text: string; arabic: boolean; skeleton: string }

const AR_MAP: Record<string, string> = {
  'ب': 'b', 'ت': 't', 'ث': 't', 'ج': 'j', 'ح': 'h', 'خ': 'k', 'د': 'd', 'ذ': 'd', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 's', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'غ': 'g',
  'ف': 'f', 'ق': 'k', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h',
};
const isArabic = (s: string) => /[؀-ۿ]/.test(s);

function arabicSkeleton(w: string): string {
  let out = '';
  [...w].forEach((ch, i) => {
    if (AR_MAP[ch]) out += AR_MAP[ch];
    else if (i === 0 && ch === 'و') out += 'w';
    else if (i === 0 && ch === 'ي') out += 'y';
    // ا ع ء و ي inside a word are vowels or silent: dropped
    else if (/[0-9]/.test(ch)) out += ch;
  });
  return collapse(out);
}
function latinSkeleton(w: string): string {
  let s = w.replace(/ph/g, 'f').replace(/kh/g, 'k').replace(/sh/g, 's').replace(/th/g, 't').replace(/dh/g, 'd').replace(/gh/g, 'g').replace(/ch/g, 'j').replace(/ck/g, 'k').replace(/x/g, 'ks').replace(/q/g, 'k').replace(/c/g, 'k').replace(/v/g, 'f').replace(/p/g, 'b');
  s = s.replace(/^w/, 'W').replace(/^y/, 'Y').replace(/[aeiouyw]/g, '').replace(/W/g, 'w').replace(/Y/g, 'y'); // vowels (and glide letters inside a word) go; an initial w or y stays
  return collapse(s);
}
const collapse = (s: string) => s.replace(/(.)\1+/g, '$1');

const TOKEN_CACHE = new Map<string, Token[]>();
export function tokens(name: string): Token[] {
  const hit = TOKEN_CACHE.get(name);
  if (hit) return hit;
  const out: Token[] = [];
  for (const raw of normalizeName(name).split(' ')) {
    if (!raw || GENERIC.has(raw) || LINKS.has(raw)) continue;
    const t = stripArticle(raw);
    if (t === 'ال' || t === 'al' || t === 'el') continue;
    const arabic = isArabic(t);
    const skeleton = /^[0-9]+$/.test(t) ? t : arabic ? arabicSkeleton(t) : latinSkeleton(t);
    out.push({ text: t, arabic, skeleton });
  }
  if (TOKEN_CACHE.size > 200_000) TOKEN_CACHE.clear(); // a long list is screened name by name; the cache keeps each listed name's words, and is dropped when it grows large
  TOKEN_CACHE.set(name, out);
  return out;
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

/** How alike two single words are, 0..1: the spelling if both are in the same script, the skeleton either way (the better of the two, with a small cost for the skeleton alone). */
function wordScore(a: Token, b: Token): number {
  const sk = a.skeleton.length >= 2 && b.skeleton.length >= 2 ? jaroWinkler(a.skeleton, b.skeleton) * (a.arabic === b.arabic ? 0.98 : 0.96) : 0;
  const spelled = a.arabic === b.arabic ? jaroWinkler(a.text, b.text) : 0;
  const best = Math.max(sk, spelled);
  // very short skeletons are too ambiguous to carry a match on their own
  if (Math.min(a.skeleton.length, b.skeleton.length) <= 2 && best < 1) return best * 0.85;
  return best;
}

/** Whole-name score, 0..1. Words in any order; each word of the shorter name is matched to its best partner (used once). */
export function scoreNames(a: string, b: string): number {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  const [small, big] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const used = new Set<number>();
  let sum = 0;
  for (const w of small) {
    let best = 0, at = -1;
    big.forEach((x, i) => { if (used.has(i)) return; const s = wordScore(w, x); if (s > best) { best = s; at = i; } });
    if (at >= 0 && best >= 0.6) { used.add(at); sum += best; }
  }
  let dice = (2 * sum) / (ta.length + tb.length);
  // A shorter name that is wholly inside a longer one (two or more words, each matched) is a candidate too: parties are often written shorter or longer than listed.
  if (small.length >= 2 && sum / small.length >= 0.9) dice = Math.max(dice, 0.88 + 0.06 * (small.length / big.length));
  // a one-word name (or one word left) is a weak basis: it must be near exact
  if (Math.min(ta.length, tb.length) === 1 && sum < 0.95) return dice * 0.8;
  return Math.min(1, dice);
}

/** An identifier compared without spaces, dashes or case; an IMO number matches with or without its "IMO" prefix. */
export const normalizeId = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^IMO(?=\d{7}$)/, '');

export interface ListedEntry { id: string; ref: string; kind: string; name: string; aliases: string[]; idNumbers: string[]; country: string | null }
export interface Subject { role: string; name: string; idNo?: string | null }
export interface Match { entry: ListedEntry; matchedOn: 'name' | 'alias' | 'id'; matchedText: string; score: number }

/** The best match of one subject against one entry, or null below the threshold. An identifier that matches exactly is a score of 1 whatever the name. */
export function matchEntry(subject: Subject, entry: ListedEntry, threshold: number): Match | null {
  if (subject.idNo) {
    const s = normalizeId(subject.idNo);
    if (s.length >= 5) {
      const hit = entry.idNumbers.find((x) => normalizeId(x) === s);
      if (hit) return { entry, matchedOn: 'id', matchedText: hit, score: 1 };
    }
  }
  let best: Match | null = null;
  const consider = (text: string, on: 'name' | 'alias') => {
    const score = scoreNames(subject.name, text);
    if (score >= threshold && (!best || score > best.score)) best = { entry, matchedOn: on, matchedText: text, score: Math.round(score * 1000) / 1000 };
  };
  consider(entry.name, 'name');
  for (const a of entry.aliases) consider(a, 'alias');
  return best;
}

