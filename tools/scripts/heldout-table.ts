// PER-FIELD table for a set of synthetic partner replies, for three readers: the rules alone, the model asked directly (keyOfModel: the model's own answer, before the rules check it), and the whole flow.
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/heldout-table.ts [--set=heldout|fresh]
// Replay only: no key, no .env, no call. A case without a cassette gets no model/flow reading (counted as "not asked").
// Writes docs/records/PARTNER-HELDOUT-TABLE.md (heldout) or PARTNER-FRESH-TABLE.md (fresh), and fixtures/partner-<set>/field-table.json.
// Scoring per field, truth t, reading v (a null/false truth means "nothing to read"):
//   RIGHT = v equals t (both empty counts as right); WRONG = a value that differs from t (a value where t is empty counts); BLANK = no value read while t has one.
// "WRONG UNFLAGGED" (whole flow only) = WRONG, in a stored quote, with none of the flow's doubt signals (see FLAG_DEFINITION).
import fs from 'node:fs';
import path from 'node:path';
import { createGateway, fixedDictionary, cassetteDir, readCassette, setUsageSink } from '../../packages/llm/src/index.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { askPartnerModel, PARTNER_QUOTE_TASK, QUOTE_INSTRUCTIONS, QUOTE_SCHEMA } from '../../packages/sourcing/src/quote/index.ts';
import type { ModelQuote } from '../../packages/sourcing/src/quote/index.ts';
import type { PartnerQuoteRead, PartnerReplyRead } from '../../packages/sourcing/src/contracts.ts';
import type { PartnerCase } from '../../fixtures/partner-cases/types.ts';
import { keyOfModel, keyOfTruth, modelRequestText, runCase, sameField, type Key } from '../../fixtures/partner-cases/run.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const setName = (process.argv.find((a) => a.startsWith('--set=')) ?? '--set=heldout').slice(6);
if (setName !== 'heldout' && setName !== 'fresh') { console.error('--set must be heldout or fresh'); process.exit(2); }
if (process.env.REPORT_ONLY !== '1') { console.error('This script only replays. Run it with REPORT_ONLY=1 (it never calls a model and never reads .env).'); process.exit(2); }

const FIELDS = ['outcome', 'currency', 'unit_amount', 'unit', 'transit_days', 'valid_until', 'carrier', 'routing', 'coverage', 'warnings'] as const;
type Field = (typeof FIELDS)[number];
const LABEL: Record<Field, string> = { outcome: 'outcome', currency: 'currency', unit_amount: 'amount (unit_amount)', unit: 'unit', transit_days: 'transit_days', valid_until: 'valid_until', carrier: 'carrier', routing: 'routing (incl. via_port)', coverage: 'coverage', warnings: 'warnings' };
const READERS = ['rules', 'model', 'flow'] as const;
type Reader = (typeof READERS)[number];
const READER_NAME: Record<Reader, string> = { rules: 'RULES alone', model: 'MODEL asked directly', flow: 'WHOLE FLOW' };
type Verdict = 'right' | 'wrong' | 'blank';
// The truth type (fixtures/partner-cases/types.ts PartnerTruth) has no carrier field: carrier is listed, never scored.
const SCORED: Field[] = FIELDS.filter((f) => f !== 'carrier');

/** What the flow returns that signals doubt (all of it is read from the PartnerQuoteRead and the ReadPartnerReplyResult, nothing is added). */
const FLAG_DEFINITION = [
  '`warnings` is not empty (the partner\'s own schedule warnings, an expired validity, the model\'s warnings)',
  '`charge_notes` is not empty (what the partner says is not included, and every finding of the reader\'s checks: figure not in the mail, parts not adding up, routing or coverage left out, date not in the mail)',
  '`notes` is not empty (the partner\'s conditions as the model copied them)',
  '`confidence` is `unsure` (the reader sets it whenever a check made a finding)',
  'the result\'s `notes` (the blocking and non-blocking findings of the checks, or "the model gave no usable answer") is not empty',
  'the flow did not store a single price at all: outcome `options` (a person picks), `declined` or nothing is not a stored wrong value',
];

interface Reading { key: Key | null; /** the raw quote read (rules, flow) */ quote: PartnerQuoteRead | null; carrier: string | null; flagged: boolean; flaggedByDoubt: boolean; flagWhy: string[]; confidence: string | null }

const valueOf = (k: Key, f: Field, carrier: string | null): unknown => {
  switch (f) {
    case 'outcome': return k.outcome;
    case 'routing': return k.routing || k.via_port ? { routing: k.routing, via_port: k.via_port } : null;
    case 'warnings': return k.warnings ? true : null;
    case 'carrier': return carrier;
    default: return k[f as keyof Key] ?? null;
  }
};
const truthValue = (c: PartnerCase, f: Field): unknown => {
  const t = keyOfTruth(c) as Partial<Key>;
  if (f === 'outcome') return t.outcome;
  if (t.outcome !== 'quote') return null;   // declined / options / nothing: no value fields
  if (f === 'routing') return t.routing || t.via_port ? { routing: t.routing ?? null, via_port: t.via_port ?? null } : null;
  if (f === 'warnings') return t.warnings ? true : null;
  return (t as Record<string, unknown>)[f] ?? null;
};
const same = (f: Field, a: unknown, b: unknown): boolean => {
  if (f === 'routing') { const x = a as { routing: string | null; via_port: string | null }, y = b as { routing: string | null; via_port: string | null }; return sameField('routing', x.routing, y.routing) && sameField('via_port', x.via_port, y.via_port); }
  return sameField(f as keyof Key, a, b);
};
const verdict = (f: Field, read: unknown, truth: unknown): Verdict => {
  if (f === 'outcome') return read === truth ? 'right' : read === 'nothing' ? 'blank' : 'wrong';
  if (read == null) return truth == null ? 'right' : 'blank';
  if (truth == null) return 'wrong';
  return same(f, read, truth) ? 'right' : 'wrong';
};
const show = (v: unknown): string => (v == null ? 'null' : typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v));

function flagsOf(read: PartnerReplyRead, notes: string[]): { flagged: boolean; byDoubt: boolean; why: string[]; confidence: string | null } {
  if (!read || read.kind !== 'quote') return { flagged: true, byDoubt: true, why: ['no price stored'], confidence: null };
  const why: string[] = [];
  if (read.warnings.length) why.push(`warnings(${read.warnings.length})`);
  if (notes.length) why.push(`result.notes(${notes.length})`);
  if (read.confidence === 'unsure') why.push('confidence=unsure');
  const byDoubt = why.length > 0;
  if (read.charge_notes.length) why.push(`charge_notes(${read.charge_notes.length})`);
  if (read.notes) why.push('notes');
  return { flagged: why.length > 0, byDoubt, why, confidence: read.confidence };
}

const plain = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Sentences / lines of the mail that mention any of the needles (case-insensitive). */
function sentencesWith(c: PartnerCase, needles: RegExp[]): string[] {
  const raw = `Subject: ${c.reply.subject}\n${c.reply.body}\n${c.reply.attachments ?? ''}`;
  const pieces = raw.split(/\n+|(?<=[.!?])\s+(?=[A-Z])/).map(plain).filter(Boolean);
  const out: string[] = [];
  for (const p of pieces) if (needles.some((n) => n.test(p)) && !out.includes(p)) out.push(p.length > 260 ? `${p.slice(0, 257)}...` : p);
  return out.slice(0, 3);
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function numberNeedles(n: number): RegExp[] {
  const fixed = n.toFixed(2).replace(/\.00$/, '');
  const [i = '', d] = fixed.split('.');
  const grouped = i.replace(/\B(?=(\d{3})+(?!\d))/g, '[,. \\u00a0\\u202f]?');
  return [new RegExp(`(?<![\\d])${grouped}${d ? `[.,]${d}` : '(?:[.,]\\d{1,2})?'}(?![\\d])`)];
}
function sourceFor(c: PartnerCase, f: Field, v: unknown, k: Key): string[] {
  let needles: RegExp[] = [];
  if (f === 'unit_amount' && typeof v === 'number') needles = numberNeedles(v);
  else if (f === 'currency' && typeof v === 'string') needles = [new RegExp(`\\b${esc(v)}\\b`, 'i'), /[$€£]|riyal|dirham|دولار|درهم|ريال/i];
  else if (f === 'unit') needles = [new RegExp(esc(String(v).replace('per_', 'per ').replace('_', ' ')), 'i'), /per\s+(container|cbm|kg|truck|pallet|\d{2}\s?(?:ft|hc|gp)|40|20)|\/\s?(cbm|kg|truck|pallet|cntr|container)|lump|all[- ]?in|\bw\/m\b/i, ...(k.unit_amount ? numberNeedles(k.unit_amount) : [])];
  else if (f === 'routing') {
    const vv = v as { routing: string | null; via_port: string | null };
    needles = [...(vv.via_port ? [new RegExp(esc(vv.via_port), 'i')] : []), /direct|non-?stop|trans-?ship|\bvia\b|feeder|mother ?vessel|مباشر|عبر/i];
  } else if (f === 'coverage') {
    const vv = v as { covers_to: string | null };
    needles = [...(vv.covers_to ? [new RegExp(esc(vv.covers_to), 'i')] : []), /\bCY\b|\bCFS\b|door|\bDAP\b|\bDDP\b|port to port|port-to-port|only|excl|incl|deliver|inland|up to|فقط|غير شامل|شامل/i];
  } else if (f === 'transit_days' && typeof v === 'number') needles = [new RegExp(`\\b${v}\\b`), /transit|days?|dys/i];
  else if (f === 'valid_until' && typeof v === 'string') needles = [/valid|validity|till|until|expir|يسري|صالح/i];
  return needles.length ? sentencesWith(c, needles) : [];
}

interface Row { c: PartnerCase; r: Record<Reader, Reading | null>; }

async function main(): Promise<void> {
  let CASES: PartnerCase[];
  try {
    const mod = (await import(`../../fixtures/partner-${setName}/index.ts`)) as { CASES?: PartnerCase[] };
    CASES = mod.CASES ?? [];
  } catch {
    console.log(`No set "${setName}": fixtures/partner-${setName}/index.ts does not exist (yet). Nothing written.`);
    return;
  }
  if (!CASES.length) { console.log(`The set "${setName}" holds no cases. Nothing written.`); return; }
  setUsageSink(() => undefined);   // the reader refuses to run without a sink; a replay costs nothing and logs nothing here
  const dir = cassetteDir();
  // recorded = a cassette exists for the SHIELDED request (name-shield gateway, fixture dictionary: decision 28)
  const keyer = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: 'replay', dir });
  const recordedIds = new Set<string>();
  for (const c of CASES) { const f = await keyer.cassetteFileOf({ name: PARTNER_QUOTE_TASK, instructions: QUOTE_INSTRUCTIONS, schema: QUOTE_SCHEMA, text: modelRequestText(c), maxTokens: 4000 }); if (f && readCassette(f)) recordedIds.add(c.id); }
  const hasCassette = (c: PartnerCase) => recordedIds.has(c.id);
  const replayer = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: 'replay', dir });

  const rows: Row[] = [];
  for (const c of CASES) {
    const rules = await runCase(c, null);
    const rq = rules.result.read && rules.result.read.kind === 'quote' ? rules.result.read : null;
    const rf = flagsOf(rules.result.read, rules.result.notes);
    const row: Row = { c, r: { rules: { key: rules.key, quote: rq, carrier: rq?.carrier ?? null, flagged: rf.flagged, flaggedByDoubt: rf.byDoubt, flagWhy: rf.why, confidence: rf.confidence }, model: null, flow: null } };
    if (hasCassette(c)) {
      const { data, failed } = await askPartnerModel(replayer, modelRequestText(c));
      if (!failed && data) {
        const m: ModelQuote = data;
        row.r.model = { key: keyOfModel(m, c), quote: null, carrier: m.carrier || null, flagged: false, flaggedByDoubt: false, flagWhy: [], confidence: m.outcome === 'quote' ? m.confidence : null };
        const full = await runCase(c, replayer);
        const fq = full.result.read && full.result.read.kind === 'quote' ? full.result.read : null;
        const ff = flagsOf(full.result.read, full.result.notes);
        row.r.flow = { key: full.key, quote: fq, carrier: fq?.carrier ?? null, flagged: ff.flagged, flaggedByDoubt: ff.byDoubt, flagWhy: ff.why, confidence: ff.confidence };
      }
    }
    rows.push(row);
  }

  // ── count ──
  type Cell = { right: number; wrong: number; blank: number; unflagged: number; unflaggedDoubt: number; unflaggedCases: string[] };
  const table: Record<Reader, Record<Field, Cell>> = { rules: {} as never, model: {} as never, flow: {} as never };
  for (const rd of READERS) for (const f of FIELDS) table[rd][f] = { right: 0, wrong: 0, blank: 0, unflagged: 0, unflaggedDoubt: 0, unflaggedCases: [] };
  const notAsked: Record<Reader, number> = { rules: 0, model: rows.filter((x) => !x.r.model).length, flow: rows.filter((x) => !x.r.flow).length };
  const perCase: string[] = [];
  const unflaggedLines: Record<'money' | 'where' | 'other', string[]> = { money: [], where: [], other: [] };
  const carrierLines: string[] = [];
  const caseJson: Record<string, unknown> = {};
  for (const row of rows) {
    const { c } = row;
    const cells: string[] = [];
    const jc: Record<string, unknown> = {};
    for (const rd of READERS) {
      const rr = row.r[rd];
      if (!rr || !rr.key) { cells.push(`${READER_NAME[rd]}: not asked (no cassette)`); continue; }
      const bad: string[] = [];
      const jr: Record<string, unknown> = {};
      for (const f of SCORED) {
        const tv = truthValue(c, f);
        const rv = valueOf(rr.key, f, rr.carrier);
        const v = verdict(f, rv, tv);
        table[rd][f][v]++;
        jr[f] = { read: rv, truth: tv, verdict: v };
        if (v !== 'right') bad.push(`${f} ${v.toUpperCase()}: read ${show(rv)}, truth ${show(tv)}`);
        // A wrong value stored by the whole flow with no doubt signal. Only a stored quote counts; the outcome field is a wrong value only when the flow stored a quote or a decline (not "nothing", not "options").
        if (rd === 'flow' && v === 'wrong' && f !== 'warnings') {
          const stored = rr.key.outcome === 'quote' || (f === 'outcome' && rr.key.outcome === 'declined');
          if (stored && !rr.flaggedByDoubt) table.flow[f].unflaggedDoubt++;
          if (stored && !rr.flagged) {
            table.flow[f].unflagged++; table.flow[f].unflaggedCases.push(c.id);
            const src = sourceFor(c, f, rv, rr.key);
            const line = `- **${c.id}** (${c.group}) \`${f}\`: read ${show(rv)}, truth ${show(tv)}. Mail: ${src.length ? src.map((s) => `"${s}"`).join(' / ') : '(no sentence in the mail carries this value)'}`;
            unflaggedLines[f === 'unit_amount' || f === 'unit' || f === 'currency' ? 'money' : f === 'routing' || f === 'coverage' ? 'where' : 'other'].push(line);
          }
        }
      }
      jr.carrier = rr.carrier;
      jc[rd] = jr;
      cells.push(`${READER_NAME[rd]}: ${bad.length ? bad.join('; ') : 'all fields right'}${rd === 'flow' && bad.length ? ` [flags: ${rr.flagWhy.length ? rr.flagWhy.join(', ') : 'NONE'}]` : ''}`);
    }
    perCase.push(`- **${c.id}** (${c.group}, truth ${c.truth.outcome})\n${cells.map((x) => `  - ${x}`).join('\n')}`);
    carrierLines.push(`| ${c.id} | ${row.r.rules?.carrier ?? '-'} | ${row.r.model ? (row.r.model.carrier ?? '-') : '(not asked)'} | ${row.r.flow ? (row.r.flow.carrier ?? '-') : '(not asked)'} |`);
    caseJson[c.id] = jc;
  }

  const cellOf = (rd: Reader, f: Field): string => {
    const x = table[rd][f];
    if (f === 'carrier') return 'n/s | n/s | n/s | n/s';
    return `${x.right} | ${x.wrong} | ${x.blank} | ${rd === 'flow' ? (f === 'warnings' ? 'n/a' : x.unflagged) : '-'}`;
  };
  const head = `| field | ${READERS.map((rd) => `${READER_NAME[rd]}: right | wrong | blank | wrong, unflagged`).join(' | ')} |`;
  const sep = `|---|${READERS.map(() => '---|---|---|---').join('|')}|`;
  const body = FIELDS.map((f) => `| ${LABEL[f]}${f === 'carrier' ? ' (not scored (no truth))' : ''} | ${READERS.map((rd) => cellOf(rd, f)).join(' | ')} |`);
  const sumOf = (rd: Reader, k: 'right' | 'wrong' | 'blank' | 'unflagged') => SCORED.reduce((a, f) => a + (k === 'unflagged' && f === 'warnings' ? 0 : table[rd][f][k]), 0);
  const totals = `| TOTAL (9 scored fields x ${rows.length} cases) | ${READERS.map((rd) => `${sumOf(rd, 'right')} | ${sumOf(rd, 'wrong')} | ${sumOf(rd, 'blank')} | ${rd === 'flow' ? sumOf(rd, 'unflagged') : '-'}`).join(' | ')} |`;
  const money = (rd: Reader) => (['currency', 'unit_amount', 'unit'] as Field[]).reduce((a, f) => ({ right: a.right + table[rd][f].right, wrong: a.wrong + table[rd][f].wrong, blank: a.blank + table[rd][f].blank }), { right: 0, wrong: 0, blank: 0 });
  const doubtLine = SCORED.filter((f) => f !== 'warnings' && table.flow[f].unflaggedDoubt > 0).map((f) => `${f} ${table.flow[f].unflaggedDoubt}`);

  const md = [
    `# Per-field table, set "${setName}" (${rows.length} cases), replay only`,
    '',
    `Generated by \`REPORT_ONLY=1 pnpm exec tsx tools/scripts/heldout-table.ts --set=${setName}\` from the recorded cassettes (no live call, no key). The truth is the \`truth\` of each case (what a careful person reads). Model readings: ${rows.length - notAsked.model} of ${rows.length}; whole flow: ${rows.length - notAsked.flow} of ${rows.length}.`,
    '',
    '## The three readers',
    '- **RULES alone**: `runCase(case, null)`: `readPartnerReply` with no model.',
    '- **MODEL asked directly**: `askPartnerModel` (the recorded answer to the request the product makes) turned into a reading by `keyOfModel`: the model\'s own answer BEFORE the rules check it. (There is no `groundModel` in the code; `keyOfModel` is what the harness uses, so that is what is counted. A routing or coverage the model gave is counted as read even when the product would later drop it for not being in the mail.)',
    '- **WHOLE FLOW**: `runCase(case, replayingReader)`: `readPartnerReply` with the recording reader: the model reads, the rules check it.',
    '',
    '## How a field is scored',
    '- **RIGHT**: the value equals the truth (numbers within 0.006; text case-insensitive). When the truth is empty (null, or `warnings: false`) an empty reading is RIGHT.',
    '- **WRONG**: a value that differs from the truth, including any value where the truth is empty, and a wrong `outcome`.',
    '- **BLANK**: no value read where the truth has one (no quote read at all counts as BLANK for every field; for `outcome`, BLANK is the reader returning nothing).',
    '- `outcome` follows the harness: quote / options / declined / nothing. When the truth outcome is not a quote, its value fields are empty. `routing` is right only when routing AND via_port both match; `coverage` only when from, to and covers_to all match (a partly right coverage is WRONG). `warnings`: the truth is "the reading carries a warning" yes/no.',
    '- `transit_days`, `valid_until`, `unit_amount`, `currency`, `unit`: compared as the harness compares them (`sameField`).',
    '- **carrier**: `PartnerTruth` (fixtures/partner-cases/types.ts) has no carrier field, so carrier is **not scored (no truth)**; what each reader read is listed below. No truth was invented.',
    '',
    '## WRONG UNFLAGGED: what counts as a flag',
    'A "wrong, unflagged" is a field of the WHOLE FLOW that is WRONG in a stored quote (or a stored decline, for outcome) where NONE of these doubt signals the flow returns is present:',
    ...FLAG_DEFINITION.map((x) => `- ${x}`),
    'So a wrong value is "flagged" if ANY signal above is present, even a generic one (a "not included" line, a conditions note), because the flow shows it to the person beside the price. A STRICTER reading (only `warnings`, check findings in the result notes, or `unsure` count as doubt) is given in the line after the table.',
    '`warnings` has no "unflagged" column (a warning that is wrong is itself the flag).',
    '',
    '## Per-field counts',
    head, sep, ...body, totals,
    '',
    `Money fields only (currency + amount + unit, ${3 * rows.length} readings per reader): rules right ${money('rules').right} / wrong ${money('rules').wrong} / blank ${money('rules').blank}; model right ${money('model').right} / wrong ${money('model').wrong} / blank ${money('model').blank}; whole flow right ${money('flow').right} / wrong ${money('flow').wrong} / blank ${money('flow').blank}.`,
    `Whole flow, wrong values stored with no flag (any signal): ${sumOf('flow', 'unflagged')}. Under the stricter reading (only warnings / check findings / unsure count as a flag; a generic "not included" or conditions note does not): ${doubtLine.length ? doubtLine.join('; ') : 'none'}.`,
    '',
    '## WRONG VALUE ACCEPTED WITH NO FLAG (whole flow)',
    '### Money: amount, unit, currency',
    ...(unflaggedLines.money.length ? unflaggedLines.money : ['- none']),
    '',
    '### Routing and coverage',
    ...(unflaggedLines.where.length ? unflaggedLines.where : ['- none']),
    '',
    '### Other fields (outcome, transit_days, valid_until)',
    ...(unflaggedLines.other.length ? unflaggedLines.other : ['- none']),
    '',
    '## Carrier: not scored (no truth). What each reader read',
    '| case | rules | model asked directly | whole flow |', '|---|---|---|---|', ...carrierLines,
    '',
    '## Per case, field by field (only fields that are not RIGHT are listed)',
    ...perCase,
  ].join('\n');

  fs.mkdirSync(path.join(root, 'docs/records'), { recursive: true });
  const outFile = setName === 'heldout' ? 'PARTNER-HELDOUT-TABLE.md' : 'PARTNER-FRESH-TABLE.md';
  fs.writeFileSync(path.join(root, 'docs/records', outFile), `${md}\n`);
  fs.mkdirSync(path.join(root, `fixtures/partner-${setName}`), { recursive: true });
  const summary = Object.fromEntries(READERS.map((rd) => [rd, Object.fromEntries(FIELDS.map((f) => [f, { right: table[rd][f].right, wrong: table[rd][f].wrong, blank: table[rd][f].blank, ...(rd === 'flow' ? { wrongUnflagged: table[rd][f].unflagged, wrongUnflaggedCases: table[rd][f].unflaggedCases } : {}) }]))]));
  fs.writeFileSync(path.join(root, `fixtures/partner-${setName}/field-table.json`), `${JSON.stringify({ set: setName, cases: rows.length, summary, perCase: caseJson }, null, 2)}\n`);
  console.log(`${head}\n${sep}\n${body.join('\n')}\n${totals}\n\nwrong, unflagged (whole flow): ${sumOf('flow', 'unflagged')}\n(full table: docs/records/${outFile})`);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
