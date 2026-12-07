// Free (no model, no key, no .env): what the "do not pre-answer Yes" rule does on the saved coverage readings of the two partner sets.
//   pnpm exec tsx tools/scripts/coverage-unanswered-check.ts
// The whole flow is replayed from the cassettes (mode 'replay': it can never call) to get the sentence the product would store; the pre-answer is the product's own preAnswerOf.
// Places are read from the local development database's ref_unlocode (read only) with the starter aliases, as a company of Qatar would have them. Writes docs/records/COVERAGE-PREANSWER-CHECK.md.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { PORT_ROW_SQL, PortResolver, STARTER_ALIASES, fullKey, portModeOfLane, type PortRow } from '../../packages/kernel/src/index.ts';
import { createGateway, fixedDictionary, cassetteDir, setUsageSink } from '../../packages/llm/src/index.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { preAnswerOf } from '../../packages/quoting/src/compare/choose-coverage.ts';
import { limitingWords, otherPlaces } from '../../packages/quoting/src/compare/coverage-limits.ts';
import { stopsShort } from '../../packages/quoting/src/compare/coverage.ts';
import { runCase } from '../../fixtures/partner-cases/run.ts';
import type { PartnerCase } from '../../fixtures/partner-cases/types.ts';
import { CASES as FRESH } from '../../fixtures/partner-fresh/index.ts';
import { CASES as HELD } from '../../fixtures/partner-heldout/index.ts';

type Flow = { read: { from: string | null; to: string | null; covers_to: string | null; limited?: boolean } | null; verdict: string };
// pg is the db package's dependency, not the tools'
const pg = createRequire(new URL('../../packages/db/package.json', import.meta.url))('pg') as { Client: new (o: { connectionString: string }) => { connect(): Promise<void>; query(q: string): Promise<{ rows: unknown[] }>; end(): Promise<void> } };
const db = new pg.Client({ connectionString: process.env.CHECK_DB_URL ?? 'postgres://postgres:postgres@127.0.0.1:5442/spot' });
await db.connect();
await db.query('SET default_transaction_read_only = on');
const rows = (await db.query(PORT_ROW_SQL)).rows as PortRow[];
await db.end();
const resolver = new PortResolver(rows, new Map(STARTER_ALIASES.map((a) => [fullKey(a.written), a.locode]))).withHome('QA');
setUsageSink(() => {});
const reader = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: 'replay', dir: cassetteDir() });

const side = (text: string, mode: PartnerCase['lane']['mode']) => {
  const r = resolver.resolve(text, null, portModeOfLane(mode));
  const code = r.status === 'known' ? r.code : null;
  return { locode: code, names: [r.status === 'known' ? r.name : '', text, code ?? ''].filter(Boolean) };
};
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

const dangerous: string[] = [], details: string[] = [];
const tally = { a: { unanswered: 0, no: 0, yes: 0, n: 0 }, reach: { unanswered: 0, no: 0, yes: 0, n: 0, sentence: 0 } };
const costRows: string[] = [], missing: string[] = [], skipped: string[] = [];
for (const [set, cases] of [['fresh', FRESH], ['heldout', HELD]] as const) {
  const table = JSON.parse(fs.readFileSync(`fixtures/partner-${set}/field-table.json`, 'utf8')) as { perCase: Record<string, { flow: { coverage?: Flow } }> };
  for (const c of cases as PartnerCase[]) {
    const f = table.perCase[c.id]?.flow.coverage;
    if (!f) continue;
    // direction A of coverage-errors.ts: read as reaching (or not stated) when it stops short
    const isA = f.verdict === 'wrong' && !!c.truth.stopShort && (!f.read || (!f.read.covers_to && !f.read.limited));
    // correct direction for a quote that does not stop short: right, or only the place / kind of place lost (directions D and E of coverage-errors.ts), never a wrong place (C)
    const truthPlace = c.truth.coverage?.covers_to ?? null, readPlace = f.read?.covers_to ?? null;
    const wrongPlace = !!truthPlace && !!readPlace && truthPlace.toLowerCase() !== readPlace.toLowerCase();
    const isReach = c.truth.outcome === 'quote' && !c.truth.stopShort && (f.verdict === 'right' || (f.verdict === 'wrong' && !wrongPlace));
    if (!isA && !isReach) continue;
    const { result } = await runCase(c, reader);
    const read = result.read;
    if (!result.usedModel && (isA || read?.kind === 'quote')) missing.push(c.id);
    if (read?.kind !== 'quote') { (isA ? dangerous : skipped).push(isA ? `| ${c.id} | (the replay gives no single price) | | | |` : c.id); continue; }
    const lane = c.lane.equipment as { origin?: string; destination?: string };
    const mode = c.lane.mode;
    const d = side(lane.destination ?? '', mode), origin = side(lane.origin ?? '', mode);
    const functions = d.locode ? rows.find((r) => r.code === d.locode)?.functions ?? null : null;
    const dest = { locode: d.locode, names: d.names, mode, functions };
    const sentence = read.evidence?.coverage?.trim() || null;
    const cov = read.coverage;
    const pre = preAnswerOf(cov, dest, { sentence, origin, resolver }).preAnswer;
    const texts = [...new Set([sentence, cov?.text].filter((x): x is string => !!x))];
    const words = [...new Set(texts.flatMap(limitingWords))];
    const places = [...new Set(texts.flatMap((x) => otherPlaces(x, { resolver, mode, dest, origin })))];
    const key = pre === null ? 'unanswered' : pre;
    const before = preAnswerOf(cov, dest).preAnswer === 'no' ? 'No' : 'Yes';
    const why = pre === 'no' ? 'the reading itself says it stops short' : pre === null ? [words.length ? `limiting words: ${words.join(', ')}` : '', places.length ? `another place: ${places.join(', ')}` : ''].filter(Boolean).join('; ')
      : !cov ? 'no coverage was stored, so it counts as not stated' : 'the stored sentence has no listed word and no other detected place';
    const line = `| ${c.id} | ${sentence ? esc(sentence) : '(none stored)'} | ${before} | ${pre === null ? '**unanswered**' : `pre-answered ${pre === 'yes' ? 'Yes' : 'No'}`} | ${esc(why)} |`;
    const t = isA ? tally.a : tally.reach;
    t.n++; t[key]++;
    if (isA) {
      dangerous.push(line);
      const body = `${c.reply.subject ?? ''}\n${c.reply.body ?? ''}`;
      details.push(`- **${c.id}**: destination "${lane.destination}"${dest.locode ? ` (${dest.locode})` : ' (not resolved)'}; stored coverage \`${JSON.stringify(cov)}\`; stopsShort on it: ${cov && stopsShort(cov, dest) ? 'yes' : 'no'}; listed words anywhere in the whole mail (not looked at by the rule): ${limitingWords(body).join(', ') || 'none'}.`);
    } else {
      if (sentence) tally.reach.sentence++;
      if (pre !== 'yes') costRows.push(line);
    }
  }
}

const md = [
  '# Coverage pre-answer check (free: saved answers, replayed; no model call)', '',
  'Generated by `pnpm exec tsx tools/scripts/coverage-unanswered-check.ts`. Sets: partner-fresh and partner-heldout. The flow is replayed from the recorded cassettes; the pre-answer is the product\'s `preAnswerOf` on the coverage and the sentence the replay stores.', '',
  missing.length ? `Cases replayed WITHOUT a model reading (cassette missing, so the rules alone): ${missing.join(', ')}.` : 'Every case below was replayed from its cassette.', '',
  'Note on the six: the field table does not record the `limited` flag, so `coverage-errors.ts` counts a reading as "reaches" even when the product had marked it limited and already suggested No. The column "suggested before the rule" shows what was really suggested.', '',
  'For a case without a cassette, the live product would add a model reading whose sentence may differ from the rules\' one shown here.', '',
  '## The rule', '',
  'No "Yes" is suggested (the dialog opens unanswered, the sentence highlighted) when the stored coverage sentence or `coverage.text` has one of the owner\'s limiting words, or names a place other than the lane\'s destination and origin. A reading that already says it stops short stays "No"; "not stated" stays "Yes". Nothing else of the mail is looked at.', '',
  'Words: up to, only, until, ex (the whole word), not included, excluded, on-carriage, for consignee\'s account (also without the \'s), port-to-port / port to port, CY, excl / excl., excluding, exclusive of; حتى، لغاية، فقط، غير مشمول / غير شامل، لا يشمل / لا تشمل، باستثناء، مستثنى، على حساب المرسل إليه، من ميناء إلى ميناء، النقل اللاحق، ساحة الحاويات (diacritics, hamza forms and attached prefixes folded). "excl" (with or without the period), "excluding" and "exclusive of" were added on the owner’s instruction (whole words; "excellent" does not match). The quote reader’s own "limited" detection (packages/sourcing/src/quote/coverage.ts) was left as it is.', '',
  'Places detected: capitalised words (up to four) after to/at/via/ex/from/delivery/an Incoterm/a dash, or before port/airport/border/only/CY/door/terminal/a dash, that the UN/LOCODE resolver or an alias knows; three capitals only as an airport code on an air lane; countries ignored; Arabic names from the RFQ reader\'s list, or an alias after إلى/حتى/من/ميناء/مطار/منفذ. A place written any other way is not detected.', '',
  `## The ${tally.a.n} dangerous readings ("reaches the destination" when it stops short)`, '',
  `**Unanswered: ${tally.a.unanswered}. Pre-answered No: ${tally.a.no}. Still pre-answered Yes: ${tally.a.yes}.**`, '',
  '| case | sentence the product stores | suggested before the rule | what the rule does | why |', '|---|---|---|---|---|', ...dangerous, '', ...details, '',
  '## The cost: readings of quotes that do reach the destination (or say nothing)', '',
  `Of ${tally.reach.n} readings with the right direction of a quote that does not stop short (right, or only the place or kind of place lost; ${tally.reach.sentence} of them store a sentence): **${tally.reach.unanswered} are now unanswered**, ${tally.reach.no} are pre-answered No, ${tally.reach.yes} stay pre-answered Yes. Before this rule none of them was unanswered.${skipped.length ? ` Not counted, the replay gives no single price: ${skipped.join(', ')}.` : ''}`, '',
  'This is a small sample: on real mail a rate that does reach the destination and says "port to port", "only", "until" or names a transit port in the same sentence will open unanswered (the sentence is looked at, not its meaning).', '',
  ...(costRows.length ? ['| case | sentence | suggested before the rule | what the rule does | why |', '|---|---|---|---|---|', ...costRows] : ['No correct reading is affected.']),
].join('\n');
fs.writeFileSync('docs/records/COVERAGE-PREANSWER-CHECK.md', `${md}\n`);
console.log(md);
