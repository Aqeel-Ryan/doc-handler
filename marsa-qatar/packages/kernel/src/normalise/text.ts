/**
 * Text normalisation profiles (SPEC §5.4). Declared per rule, because this is where false
 * positives come from.
 */
export type TextProfile = 'strict' | 'commercial' | 'descriptive' | 'numeric_text' | 'cross_script';

/** Arabic-Indic (U+0660..) and Extended Arabic-Indic / Persian (U+06F0..) digits to ASCII; Arabic separators to ASCII. */
export function asciiDigits(s: string): string {
  return s
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.') // Arabic decimal separator
    .replace(/\u066C/g, ','); // Arabic thousands separator
}

export function collapseWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN_RE = /[A-Za-z]/;

export function scriptOf(s: string): 'latin' | 'arabic' | 'mixed' | 'none' {
  const a = ARABIC_RE.test(s);
  const l = LATIN_RE.test(s);
  return a && l ? 'mixed' : a ? 'arabic' : l ? 'latin' : 'none';
}

/**
 * Legal-form equivalence classes. Applied to whole token sequences after punctuation is
 * removed, so `W.L.L`, `W.L.L.`, `WLL`, `W L L` and `ذ.م.م` all become WLL.
 * Longest sequences first.
 */
const LEGAL_FORMS: Array<[string[], string]> = [
  [['WITH', 'LIMITED', 'LIABILITY'], 'WLL'],
  [['W', 'L', 'L'], 'WLL'],
  [['\u0630\u0645\u0645'], 'WLL'],
  [['\u0630', '\u0645', '\u0645'], 'WLL'],
  [['L', 'L', 'C'], 'LLC'],
  [['FZ', 'LLC'], 'FZLLC'],
  [['F', 'Z', 'E'], 'FZE'],
  [['F', 'Z', 'C', 'O'], 'FZCO'],
  [['Q', 'P', 'S', 'C'], 'QPSC'],
  [['Q', 'S', 'C'], 'QSC'],
  [['PRIVATE', 'LIMITED'], 'PVT LTD'],
  [['PRIVATE'], 'PVT'],
  [['COMPANY'], 'CO'],
  [['LIMITED'], 'LTD'],
  [['CORPORATION'], 'CORP'],
  [['INCORPORATED'], 'INC'],
  [['S', 'A'], 'SA'],
  [['S', 'P', 'A'], 'SPA'],
  [['S', 'R', 'L'], 'SRL'],
  [['G', 'M', 'B', 'H'], 'GMBH'],
  [['A', 'S'], 'AS'],
];

function applyLegalForms(tokens: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  outer: while (i < tokens.length) {
    for (const [seq, canon] of LEGAL_FORMS) {
      if (seq.every((t, k) => tokens[i + k] === t)) {
        out.push(...canon.split(' '));
        i += seq.length;
        continue outer;
      }
    }
    out.push(tokens[i]!);
    i++;
  }
  return out;
}

/**
 * commercial: case-fold, collapse whitespace, strip punctuation, normalise legal forms, then exact.
 * Dots are deleted (so W.L.L -> WLL, CO. -> CO); other punctuation becomes a space.
 */
export function normaliseCommercial(s: string): string {
  let t = asciiDigits(s.normalize('NFKC')).toUpperCase();
  t = t.replace(/&/g, ' AND ');
  t = t.replace(/[.\u06D4]/g, ''); // ASCII period and Arabic full stop
  t = t.replace(/[^\p{L}\p{N}]+/gu, ' ');
  // Arabic: drop the definite-article-insensitive tatweel and normalise alef/yeh/teh marbuta forms
  t = t.replace(/\u0640/g, '').replace(/[\u0622\u0623\u0625]/g, '\u0627').replace(/\u0649/g, '\u064A').replace(/\u0629/g, '\u0647');
  const tokens = collapseWhitespace(t).split(' ').filter(Boolean);
  return applyLegalForms(tokens).join(' ');
}

export function normaliseStrict(s: string): string {
  return collapseWhitespace(s.normalize('NFC'));
}

/** numeric_text: strip separators, uppercase, exact. For references, HS codes, account numbers. */
export function normaliseNumericText(s: string): string {
  return asciiDigits(s.normalize('NFKC')).toUpperCase().replace(/[\s.,\-/_:]/g, '');
}

export function tokenSet(s: string): Set<string> {
  return new Set(normaliseCommercial(s).split(' ').filter((t) => t.length > 1));
}

/** Jaccard similarity over commercial-normalised token sets. */
export function tokenSetSimilarity(a: string, b: string): number {
  const A = tokenSet(a);
  const B = tokenSet(b);
  if (A.size === 0 && B.size === 0) return 1;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

export interface TextComparison {
  equal: boolean;
  /** Confidence in the equal/unequal verdict itself (not in the extracted values). */
  confidence: number;
  left: string;
  right: string;
  note?: string;
}

/** Resolves confirmed aliases for cross-script matching. Implemented against entity_alias. */
export interface AliasResolver {
  /** Returns canonical party ids whose confirmed aliases match the commercial-normalised name. */
  partiesFor(normalised: string): string[];
}

export interface CompareOptions {
  descriptiveThreshold?: number;
  aliases?: AliasResolver;
}

export function compareText(profile: TextProfile, a: string, b: string, opts: CompareOptions = {}): TextComparison {
  switch (profile) {
    case 'strict': {
      const l = normaliseStrict(a);
      const r = normaliseStrict(b);
      return { equal: l === r, confidence: 1, left: l, right: r };
    }
    case 'commercial': {
      const l = normaliseCommercial(a);
      const r = normaliseCommercial(b);
      return { equal: l === r, confidence: 1, left: l, right: r };
    }
    case 'numeric_text': {
      const l = normaliseNumericText(a);
      const r = normaliseNumericText(b);
      return { equal: l === r, confidence: 1, left: l, right: r };
    }
    case 'descriptive': {
      const sim = tokenSetSimilarity(a, b);
      const threshold = opts.descriptiveThreshold ?? 0.6;
      // Confidence falls off near the threshold: a verdict at 0.59 vs 0.6 is not one to act on.
      const margin = Math.abs(sim - threshold);
      return {
        equal: sim >= threshold,
        confidence: Math.min(1, 0.5 + margin * 2.5),
        left: normaliseCommercial(a),
        right: normaliseCommercial(b),
        note: `token-set similarity ${sim.toFixed(2)} vs threshold ${threshold}`,
      };
    }
    case 'cross_script':
      return compareCrossScript(a, b, opts.aliases);
  }
}

/**
 * Phase 1 cross-script: same script -> commercial profile. Different scripts -> only a confirmed
 * alias can say "equal"; otherwise the verdict has zero confidence, which the engine suppresses
 * (SPEC C4). Transliteration candidates + fuzzy matching arrive in Phase 3 behind this function.
 */
function compareCrossScript(a: string, b: string, aliases?: AliasResolver): TextComparison {
  const sa = scriptOf(a);
  const sb = scriptOf(b);
  const l = normaliseCommercial(a);
  const r = normaliseCommercial(b);
  if (sa === sb || sa === 'none' || sb === 'none') return { equal: l === r, confidence: 1, left: l, right: r };
  if (aliases) {
    const pa = new Set(aliases.partiesFor(l));
    if (aliases.partiesFor(r).some((p) => pa.has(p))) {
      return { equal: true, confidence: 1, left: l, right: r, note: 'confirmed entity alias' };
    }
  }
  return { equal: false, confidence: 0, left: l, right: r, note: 'cross-script match unavailable without a confirmed alias' };
}
