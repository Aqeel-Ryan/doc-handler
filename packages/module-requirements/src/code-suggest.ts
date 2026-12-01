import type { Tx } from '@marsa/db';
import { isTariffCode } from '@marsa/kernel';
import { editionFor, type EditionInfo } from './tariff-editions.ts';

/**
 * Tariff code help. Suggestions come only from the tariff loaded for the job's country: top three, each with the words that matched and a certainty. Nothing is ever pre-selected:
 * a person picks, and goods that are novel, ambiguous or sensitive are flagged "needs specialist judgement". A shorter code, a code of the wrong length for the country (its profile's `tariff_code_length`) or a code not in the
 * tariff is flagged with "find the full code" and, for a shorter one, the full codes under it.
 */
export interface Suggestion { code12: string; description: string; certainty: 'high' | 'medium' | 'low'; score: number; why: string; prohibited: boolean; restricted: boolean }
export interface SuggestResult { edition: EditionInfo | null; suggestions: Suggestion[]; needs_specialist: boolean; reason: string | null; preselected: null; note: string | null }

const STOP = new Set(['and', 'or', 'of', 'the', 'for', 'with', 'a', 'an', 'in', 'to', 'made', 'from', 'other', 'not', 'than', 'new', 'used', 'type', 'pcs', 'pc']);
const tokens = (s: string) => [...new Set(s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length > 2 && !STOP.has(t)))];
/** Words that make goods sensitive whatever the tariff says: weapons, explosives, drugs, controlled technology, radioactive and the like. */
const SENSITIVE = /\b(weapon|firearm|ammunition|explosive|detonator|missile|drone|encrypt\w*|narcotic|cannabis|opium|radioactive|nuclear|laser|night vision|military|dual[- ]use|pharmaceutical|medicine|vaccine|hazardous|toxic|pesticide|alcohol|liquor|wine|pork|tobacco|gold|bullion|currency|antique|ivory)\b/i;

export async function suggestCodes(tx: Tx, country: string | null, description: string, on = new Date()): Promise<SuggestResult> {
  const ed = await editionFor(tx, country, on);
  const toks = tokens(description);
  if (!ed) return { edition: null, suggestions: [], needs_specialist: false, reason: null, preselected: null, note: country ? `No official tariff is loaded for ${country}, so there are no suggestions.` : 'The customs country is not known, so there are no suggestions.' };
  if (!toks.length) return { edition: ed, suggestions: [], needs_specialist: true, reason: 'There is no usable description to match.', preselected: null, note: null };
  const rows = (await tx.query(
    `SELECT code12, description_en, is_prohibited, is_restricted FROM tariff_line WHERE edition_id = $1 AND to_tsvector('english', coalesce(description_en, '')) @@ to_tsquery('english', $2)
     ORDER BY ts_rank(to_tsvector('english', coalesce(description_en, '')), to_tsquery('english', $2)) DESC LIMIT 60`, [ed.id, toks.map((t) => t.replace(/[^a-z0-9]/g, '')).filter(Boolean).join(' | ')])).rows as Array<{ code12: string; description_en: string | null; is_prohibited: boolean; is_restricted: boolean }>;
  const scored = rows.map((r) => {
    const dt = new Set(tokens(r.description_en ?? ''));
    const hit = toks.filter((t) => dt.has(t) || [...dt].some((d) => d.startsWith(t) || t.startsWith(d)));
    const cover = hit.length / toks.length; // how much of what was said the line covers
    const tight = hit.length / Math.max(dt.size, 1); // how much of the line is what was said
    return { r, hit, score: Math.round((cover * 0.7 + tight * 0.3) * 100) / 100 };
  }).sort((a, b) => b.score - a.score).slice(0, 3);
  const suggestions: Suggestion[] = scored.map(({ r, hit, score }) => ({
    code12: r.code12, description: r.description_en ?? '', score, certainty: score >= 0.7 ? 'high' : score >= 0.45 ? 'medium' : 'low',
    why: `Matches ${hit.map((h) => `"${h}"`).join(', ')} in the tariff line`, prohibited: r.is_prohibited, restricted: r.is_restricted,
  }));
  const reasons: string[] = [];
  if (SENSITIVE.test(description)) reasons.push('The goods may be sensitive or controlled.');
  if (!suggestions.length || suggestions[0]!.certainty === 'low') reasons.push('No tariff line matches these goods well: the goods are new to this tariff or described too loosely.');
  if (suggestions.length > 1 && suggestions[0]!.score - suggestions[1]!.score < 0.08 && suggestions[0]!.code12.slice(0, 6) !== suggestions[1]!.code12.slice(0, 6)) reasons.push('The best lines are about equally good and in different headings: the goods are ambiguous.');
  if (suggestions.some((s) => s.prohibited || s.restricted)) reasons.push('A matching line is prohibited or restricted.');
  return { edition: ed, suggestions, needs_specialist: reasons.length > 0, reason: reasons.length ? reasons.join(' ') : null, preselected: null, note: null };
}

export interface CodeCheck { status: 'ok' | 'wrong_length' | 'short_code' | 'not_in_tariff' | 'no_tariff'; message: string | null; candidates: Array<{ code12: string; description: string }> }

/** Is this a usable code in the country's tariff? `length` is the country profile's code length. A shorter code (a heading, or an older length) is not accepted: the full codes under it are offered. */
export async function checkCode(tx: Tx, country: string | null, raw: string, on = new Date(), length: number | null = null): Promise<CodeCheck> {
  const code = raw.replace(/[\s.]/g, '');
  const ed = await editionFor(tx, country, on);
  const full = length ? `${length}-digit code` : 'full tariff code';
  if (length && /^\d{6,}$/.test(code) && code.length < length) {
    const c = ed ? (await tx.query(`SELECT code12, description_en FROM tariff_line WHERE edition_id = $1 AND code12 LIKE $2 ORDER BY code12 LIMIT 12`, [ed.id, `${code}%`])).rows.map((r) => ({ code12: r.code12 as string, description: (r.description_en as string | null) ?? '' })) : [];
    return { status: 'short_code', message: `${code} has ${code.length} digits, a shorter length than the ${length} this country's tariff uses. Find the ${full}.${c.length ? '' : ' None under it is in the loaded tariff.'}`, candidates: c };
  }
  if (!isTariffCode(code, length)) return { status: 'wrong_length', message: `"${raw}" is not a ${length ? `${length}-digit code` : 'tariff code (digits only)'}. Find the ${full}.`, candidates: [] };
  if (!ed) return { status: 'no_tariff', message: country ? `No official tariff is loaded for ${country}, so the code cannot be checked.` : 'The customs country is not known, so the code cannot be checked.', candidates: [] };
  const hit = (await tx.query(`SELECT 1 FROM tariff_line WHERE edition_id = $1 AND code12 = $2`, [ed.id, code])).rows[0];
  if (hit) return { status: 'ok', message: null, candidates: [] };
  const near = (await tx.query(`SELECT code12, description_en FROM tariff_line WHERE edition_id = $1 AND code12 LIKE $2 ORDER BY code12 LIMIT 8`, [ed.id, `${code.slice(0, Math.max(6, code.length - 4))}%`])).rows.map((r) => ({ code12: r.code12 as string, description: (r.description_en as string | null) ?? '' }));
  return { status: 'not_in_tariff', message: `${code} is not in the ${ed.name} tariff. Find the ${full}.`, candidates: near };
}

