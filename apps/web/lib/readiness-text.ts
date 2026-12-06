import { uiText, translate, norm, type TrLang } from './tr';
import { AR } from './ar-strings';
import { READINESS_WORDS } from './rfq';

/**
 * What the server says is still missing (packages/intake/src/service/readiness.ts: `{ field, text }`), in the reader's language. The API's sentences are English and some carry a place name or a lane number,
 * so no table of whole sentences can hold them: a sentence that has its own Arabic entry is used as it is; the two "not confirmed: pick the place" sentences and the lane prefix are matched by their shape;
 * everything else is put into words by its FIELD (READINESS_WORDS, the same words the readiness list uses). English keeps the API's own sentence.
 */
export function readinessLine(m: { field: string; text: string }, lang: TrLang): string {
  if (lang === 'en') return m.text;
  const lane = /^lane(\d+)\.(.+)$/.exec(m.field);
  const base = lane ? lane[2]! : m.field;
  const lead = lane ? `${translate(uiText('Lane {n}'), 'ar', { n: lane[1]! })}: ` : '';
  const bare = lane ? m.text.replace(/^Lane \d+: /, '') : m.text;
  if (AR[norm(bare)]) return lead + translate(bare, 'ar');
  const pick = /^The (origin|destination) \("(.*)"\) is not confirmed: pick the place\.$/.exec(bare);
  if (pick) return lead + translate(pick[1] === 'origin' ? uiText('The origin ({place}) is not confirmed: pick the place.') : uiText('The destination ({place}) is not confirmed: pick the place.'), 'ar', { place: pick[2]! });
  if (/^lane\d+\.join$/.test(m.field)) { const j = /^Lane (\d+) ends at (\S+) but lane (\d+) starts at (\S+): the lanes must join\.$/.exec(m.text); if (j) return translate(uiText('Lane {a} ends at {x} but lane {b} starts at {y}: the lanes must join.'), 'ar', { a: j[1]!, x: j[2]!, b: j[3]!, y: j[4]! }); }
  const word = READINESS_WORDS[base];
  if (word) return lead + translate(uiText('Missing: {what}.'), 'ar', { what: translate(word, 'ar') });
  return m.text;
}
export const readinessLines = (items: Array<{ field: string; text: string }>, lang: TrLang): string[] => items.map((m) => readinessLine(m, lang));
