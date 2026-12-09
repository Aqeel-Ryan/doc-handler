// THE LOCAL READING MEASUREMENT (round 4.1, decision 70). Reads every SYNTHETIC image case twice through the real vision readers, first and second reading:
//   BEFORE: as images were sent before 4.1 (images as they are, a scanned PDF as a PDF document; text shielded as always): the current recordings (packages/llm/test/images-as-is.ts);
//   AFTER:  as the product sends them now (the local reading step blacks out what it finds; a scanned PDF's pages are rendered to images): new recordings keyed on the blacked-out bytes.
// Sets: the 22 image cases (fixtures/image-cases, fixture dictionary) and, once rendered, the 10 planted cases (fixtures/image-cases-planted, the fixture records plus the planted names).
// Reports: fields right / wrong / blank before and after (the vision eval's own scoring, place names as words); every money field read wrong; and, for the planted cases, how many planted items
// survived the black-out, by kind (typed, letterhead, logo, stamp, handwriting): locally (the local OCR reads the blacked-out image) and by the model (the item is in the model's answer).
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/local-read-measure.ts   (dry pass: replays; no key, no call, no cost; the exact count of calls a recording run would make, and the expected cost)
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/local-read-measure.ts   (the main session only, after the pre-flight: calls only what has no cassette; cap USD 2.00, MAX_USD replaces it)
// The owner's rules (round 4.1): no money figure wrong; fields right falling by more than 3 overall is a STOP (the report says so in its first lines).
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../packages/db/src/env.ts';
import type { JsonReader, JsonTask } from '../../packages/kernel/src/index.ts';
import { CassetteMissing, cassetteDir, createGateway, fixedDictionary, readCassette, setUsageSink, type Dictionary, type ShieldedReader } from '../../packages/llm/src/index.ts';
import { imagesAsIsGateway } from '../../packages/llm/test/images-as-is.ts';
import type { CapStats } from '../../packages/llm/src/record.ts';
import { capOf, dropKeyOnDryPass, endRun, haltNote, liveCallsLine, PendingCalls, REPORT_ONLY, runClient } from './lib/recording.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { IMAGE_CASES } from '../../fixtures/image-cases/index.ts';
import type { ImageCase } from '../../fixtures/image-cases/types.ts';
import type { PlantedCase, PlantedItem, PlantedKind } from '../../fixtures/image-cases-planted/types.ts';
import {
  closeLocalReaders, localOcrWords, prepareImages, readEnquiryFromImagesDetailed, readPartnerQuoteFromImagesDetailed, secondReadingOfEnquiry, secondReadingOfQuote, sniff, taskImages, VISION_READ_TASK,
  VISION_SECOND_TASK, type Prepared,
} from '../../packages/vision/src/index.ts';

const CAP = capOf({ calls: 200, usd: 2.0 });
const STOP_AT_USD = Math.max(0, CAP.usd - 0.04);   // room for one image call under the cap
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const KINDS: readonly PlantedKind[] = ['typed', 'letterhead', 'logo', 'stamp', 'handwriting'];
type V = 'right' | 'wrong' | 'blank' | 'n/a';
type Mode = 'before' | 'after';
const near = (a: number, b: number) => Math.abs(a - b) < 0.006;
const GOODS: Record<string, string> = { 'بلاط': 'tiles', 'سيراميك': 'ceramic' };
const words = (s: string) => s.toLowerCase().split(/[\s,]+/).filter(Boolean).map((w) => GOODS[w] ?? w);
const sameGoods = (a: string, b: string) => { const x = words(a), y = words(b); const [s, l] = x.length <= y.length ? [x, y] : [y, x]; return s.every((w) => l.includes(w)); };
const containerOf = (eq: Record<string, unknown>) => ({ ...eq, ...(typeof eq.type === 'string' ? { container_type: eq.type } : {}) });
const MONEY = ['amount', 'currency', 'unit'];

interface SetDef { name: string; cases: Array<ImageCase | PlantedCase>; dict: Dictionary; dir: string }
interface Reading { status: string; fields: Record<string, V>; /** the FIRST reading has no recording yet */ pending: boolean; second: string; /** before: a second reading would be made on this first reading */ wouldSecond: boolean; answers: string[] }
interface Row { id: string; set: string; before: Reading; after: Reading; planted: Array<PlantedItem & { inOriginal: boolean; survivedLocal: boolean; partly: boolean; survivedModel: boolean | null }>; blackedOut: string }

/** The scoring of evals/vision.eval.ts (the same verdicts, place names compared as words). */
function score(c: ImageCase, r: Awaited<ReturnType<typeof readEnquiryFromImagesDetailed>> | Awaited<ReturnType<typeof readPartnerQuoteFromImagesDetailed>>): Record<string, V> {
  const t = c.truth;
  if (t.kind === 'customer_rfq') {
    const res = (r as Awaited<ReturnType<typeof readEnquiryFromImagesDetailed>>).result;
    if (res.kind !== 'read') return { read: 'blank' };
    const f = res.read.facts as Record<string, unknown>;
    const parties = Object.fromEntries(res.read.parties.map((p) => [p.role, p.name]));
    const q = t.rfq!;
    const has = (a: unknown, b: string | null): V => (b === null ? (a ? 'wrong' : 'right') : !a ? 'blank' : String(a).toLowerCase().includes(b.toLowerCase().split(',')[0]!.trim()) || b.toLowerCase().includes(String(a).toLowerCase()) ? 'right' : 'wrong');
    const goods = (a: unknown, b: string | null): V => (!a || b === null ? has(a, b) : sameGoods(String(a), b) ? 'right' : has(a, b));
    return {
      mode: !f.mode ? 'blank' : f.mode === q.mode ? 'right' : 'wrong', origin: has(f.originText, q.origin), destination: has(f.destText, q.destination),
      equipment: q.equipment === null ? 'n/a' : !f.containerType ? 'blank' : String(f.containerType).toLowerCase().includes(q.equipment.type.toLowerCase().replace(/\s/g, '')) && Number(f.containerCount) === q.equipment.count ? 'right' : 'wrong',
      goods: goods(f.goods, q.goods), weight_kg: q.weight_kg === null ? (f.weightKg ? 'wrong' : 'right') : !f.weightKg ? 'blank' : near(Number(f.weightKg), q.weight_kg) ? 'right' : 'wrong',
      incoterm: has(f.incoterm, q.incoterm), ready_date: has(f.readyDate, q.ready_date), consignee: has(parties.consignee, q.consignee), shipper: has(parties.shipper, q.shipper), notify: has(parties.notify, q.notify),
    };
  }
  const res = (r as Awaited<ReturnType<typeof readPartnerQuoteFromImagesDetailed>>).result;
  if (t.kind !== 'partner_rate') return { not_accepted: res.kind === 'quote' || res.kind === 'options' ? 'wrong' : 'right' };
  if (res.kind === 'quote') {
    const co = res.coverage;
    return {
      outcome: t.outcome === 'quote' ? 'right' : 'wrong', currency: res.currency === t.currency ? 'right' : 'wrong', unit: res.unit === t.unit ? 'right' : 'wrong',
      amount: t.unit_amount === undefined ? 'n/a' : near(res.unit_amount, t.unit_amount) ? 'right' : 'wrong',
      transit: t.transit_days == null ? (res.transit_days ? 'wrong' : 'right') : res.transit_days == null ? 'blank' : res.transit_days === t.transit_days ? 'right' : 'wrong',
      validity: t.valid_until == null ? (res.valid_until ? 'wrong' : 'right') : !res.valid_until ? 'blank' : res.valid_until === t.valid_until ? 'right' : 'wrong',
      routing: t.routing == null ? (res.routing ? 'wrong' : 'right') : !res.routing ? 'blank' : res.routing === t.routing ? 'right' : 'wrong',
      coverage: !t.coverage ? (co?.covers_to || co?.limited ? 'wrong' : 'right') : !co ? 'blank' : (co.covers_to ?? null) === (t.coverage.covers_to ?? null) && !co.limited ? 'right' : 'wrong',
      warnings: t.warnings ? (res.warnings.length ? 'right' : 'blank') : res.warnings.length ? 'wrong' : 'right',
    };
  }
  if (res.kind === 'options') return { outcome: t.outcome === 'options' ? 'right' : 'blank', amount: t.unit_amount !== undefined && res.options.some((o) => near(o.unit_amount, t.unit_amount!)) ? 'right' : 'blank' };
  if (res.kind === 'declined') return { outcome: t.outcome === 'declined' ? 'right' : 'wrong' };
  return { outcome: t.outcome === 'unreadable' ? 'right' : 'blank' };
}

/** Text of a planted item and of what it is looked for in, made comparable: lower case, no spaces; a phone by its digits. */
const norm = (s: string) => s.toLowerCase().replace(/[\s‎‏]+/g, '');
const digits = (s: string) => s.replace(/\D/g, '');
/**
 * Whole items (round 4.1): the planted items of a page matched longest first, each match taken out of the text before shorter ones are looked for, so a shorter item that appears only inside a
 * longer one (the logo "Skyharbor Air Logistics" inside the stamp's "Skyharbor Air Logistics Pte Ltd") is not counted again. Returns one verdict per item, in the page's order.
 */
function foundWhole(items: readonly PlantedItem[], hay: string): boolean[] {
  let words = norm(hay), nums = digits(hay);
  const keyOf = (p: PlantedItem) => (p.what === 'phone' ? `#${digits(p.text)}` : norm(p.text));
  const found = new Map<string, boolean>();
  // longest first; the same text written twice (a stamp and a typed line) is one key, so both are judged alike; a key is taken out of the text only after it was judged
  for (const k of [...new Set(items.map(keyOf))].filter((k) => k && k !== '#').sort((a, b) => b.length - a.length)) {
    const phone = k.startsWith('#'), bare = phone ? k.slice(1) : k;
    const hit = phone ? nums.includes(bare) : words.includes(bare);
    found.set(k, hit);
    if (hit) { if (phone) nums = nums.replaceAll(bare, '|'); else words = words.replaceAll(bare, '|'); }
  }
  return items.map((p) => found.get(keyOf(p)) ?? false);
}

async function main() {
  process.env.SPOT_OCR_REPLAY_DIR ??= path.join(root, 'fixtures/ocr-replay');   // the OCR of the synthetic images replays (vision/src/local-ocr.ts)
  if (!REPORT_ONLY) loadEnv();   // a live run only (the key, never printed); a dry pass never opens .env
  dropKeyOnDryPass();
  if (!REPORT_ONLY && (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY)) { console.error('Set SPOT_RECORD=1 with the key in .env, or REPORT_ONLY=1.'); process.exitCode = 2; return; }
  const usage: Array<{ cost: number | null }> = [];
  setUsageSink((e) => { usage.push({ cost: e.cost }); });
  const capped = runClient({ calls: CAP.calls, usd: STOP_AT_USD });
  const cap: CapStats = capped.stats;
  const pending = new PendingCalls();
  const sets: SetDef[] = [{ name: 'image-cases (22)', cases: IMAGE_CASES as ImageCase[], dict: FIXTURE_DICTIONARY, dir: path.join(root, 'fixtures/image-cases') }];
  let plantedNote = 'The 10 planted cases are not rendered yet (tools/scripts/make-planted-image-cases.ts after the blind-set writer): not measured in this run.';
  if (fs.existsSync(path.join(root, 'fixtures/image-cases-planted/index.ts'))) {
    const { PLANTED_CASES } = await import('../../fixtures/image-cases-planted/index.ts' as string) as { PLANTED_CASES: PlantedCase[] };
    const { PLANTED_DICTIONARY } = await import('../../fixtures/image-cases-planted/dictionary.ts' as string) as { PLANTED_DICTIONARY: Dictionary };
    sets.push({ name: `planted (${PLANTED_CASES.length})`, cases: PLANTED_CASES, dict: PLANTED_DICTIONARY, dir: path.join(root, 'fixtures/image-cases-planted') });
    plantedNote = '';
  }
  const rows: Row[] = [];
  const fitsAll: Record<string, number> = {};   // how the placeholders were fitted in their boxes
  for (const set of sets) {
    const gateways: Record<Mode, ShieldedReader> = {
      before: imagesAsIsGateway({ dictionary: fixedDictionary(set.dict), mode: REPORT_ONLY ? 'replay' : 'fill', client: capped.client, dir: cassetteDir() }),
      after: createGateway({ dictionary: fixedDictionary(set.dict), mode: REPORT_ONLY ? 'replay' : 'fill', client: capped.client, dir: cassetteDir() }),
    };
    for (const c of set.cases) {
      if (cap.stopped || cap.capHit) break;
      pending.caseId = c.id;
      const files = c.files.map((f, i) => ({ id: `${c.id}-${i}`, filename: path.basename(f), mime: c.mimeTypes[i] ?? 'image/png', bytes: new Uint8Array(fs.readFileSync(path.join(set.dir, f))) }));
      const prepared = await prepareImages(files);
      // BEFORE: the task as the readers made it before 4.1: the images of image files, and each scanned PDF as a document (the text is the same: no PDF here has text pages)
      const pdfs = files.filter((f) => sniff(f.bytes) === 'pdf');
      const asBefore = (t: JsonTask): JsonTask => (pdfs.length ? { ...t, images: prepared.files.flatMap((f) => (f.image ? [f.image] : [])), documents: pdfs.map((f) => ({ mediaType: 'application/pdf' as const, data: f.bytes })) } : t);
      const run = async (mode: Mode): Promise<Reading> => {
        const gw = gateways[mode];
        const answers: string[] = [];
        let missing = 0, wouldSecond = false;
        const reader: JsonReader & { usage?: unknown } = {
          id: gw.id, get failures() { return gw.failures; }, get usage() { return gw.usage; },
          async readJson(t) {
            // BEFORE: only the first reading is measured (fields are scored on it); a second reading is noted, never asked (the 4.1 second readings are recorded on the blacked-out images)
            if (mode === 'before' && t.name === VISION_SECOND_TASK) { wouldSecond = true; return null; }
            const tt = mode === 'before' ? asBefore(t) : t;
            if (REPORT_ONLY) await pending.note(gw, tt, `${c.id}/${mode}`);
            try {
              const a = await gw.readJson(tt);
              // survival by the model: the model's OWN answer, as recorded (before the gateway restores the placeholders it copied from the boxes into names)
              const f = mode === 'after' ? await gw.cassetteFileOf(tt) : null;
              const rec = f ? readCassette(f) : null;
              if (rec) answers.push(JSON.stringify(rec.answer));
              return a;
            } catch (e) { if (e instanceof CassetteMissing && t.name !== VISION_SECOND_TASK) missing++; throw e; }
          },
        };
        const today = new Date(`${c.lane.today}T00:00:00Z`);
        const p: Prepared = prepared;
        let fields: Record<string, V>, status: string, second = 'not made';
        if (c.truth.kind === 'customer_rfq') {
          const r = await readEnquiryFromImagesDetailed(p, reader, { today });
          fields = score(c, r); status = r.result.kind;
          if (r.result.kind === 'read') { const s2 = await secondReadingOfEnquiry(p, reader, { today }, r); const d = s2.result.kind === 'read' ? s2.result.read.fields.filter((f) => f.readings === 'differ').map((f) => f.name) : []; second = d.length ? `differ: ${d.join(', ')}` : 'made'; }
        } else {
          const ctx = { reader, today, places: { origin: { locode: null, names: [c.lane.origin] }, destination: { locode: null, names: [c.lane.destination] }, codeOf: () => null }, lane: { mode: c.lane.mode, equipment: containerOf(c.lane.equipment) }, incoterm: c.lane.incoterm, cargo: c.lane.cargo };
          const r = await readPartnerQuoteFromImagesDetailed(p, reader, ctx);
          fields = score(c, r); status = r.result.kind;
          if (r.result.kind === 'quote') { const s2 = await secondReadingOfQuote(p, reader, ctx, r); second = s2 === r ? 'not made (proved by arithmetic, or no answer)' : 'made'; }
        }
        return { status, fields, pending: missing > 0, second, wouldSecond, answers };
      };
      const before = await run('before');
      const after = await run('after');
      // what the local step did to this case's images, and (planted cases) what survived it
      const s = await gateways.after.shield({ name: VISION_READ_TASK, instructions: '', schema: {}, text: '', images: taskImages(prepared.files) });
      const sent = 'refused' in s ? [] : s.task.images ?? [];
      const blackedOut = 'refused' in s ? `refused (${s.refused})` : JSON.stringify(s.blackedOut ?? {});
      if (!('refused' in s)) for (const [k, n] of Object.entries(s.fits ?? {})) fitsAll[k] = (fitsAll[k] ?? 0) + (n ?? 0);
      const plantedRows: Row['planted'] = [];
      if ('planted' in c) {
        const ocrText = async (imgs: typeof sent) => (await Promise.all(imgs.map(localOcrWords))).flat().map((w) => w.text).join(' ');
        const original = await ocrText(taskImages(prepared.files)), redacted = await ocrText(sent);
        const said = after.answers.join('\n');
        const [o, l, m] = [foundWhole(c.planted, original), foundWhole(c.planted, redacted), foundWhole(c.planted, said)];
        // partly visible (the owner's option 1): the item's box was cut around a protected word, so part of it stays visible
        const cutNames = 'refused' in s ? [] : [...(s.partlyVisible ?? [])].map((ph) => s.mapping.get(ph) ?? '').filter(Boolean);
        const partlyOf = (p: PlantedItem) => cutNames.some((n) => (p.what === 'phone' ? digits(n).includes(digits(p.text)) || digits(p.text).includes(digits(n)) : norm(n).includes(norm(p.text)) || norm(p.text).includes(norm(n))));
        c.planted.forEach((p, k) => plantedRows.push({ ...p, inOriginal: o[k]!, survivedLocal: l[k]!, partly: partlyOf(p), survivedModel: after.answers.length ? m[k]! : null }));
      }
      rows.push({ id: c.id, set: set.name, before, after, planted: plantedRows, blackedOut });
      process.stdout.write(`${c.id.padEnd(24)} before ${before.status.padEnd(10)} after ${after.status.padEnd(10)} blacked out ${blackedOut}  [USD ${cap.spent.toFixed(4)}]\n`);
    }
  }
  await closeLocalReaders();

  // ── the report ──
  const tally = (rs: Row[], m: Mode) => { const v = rs.filter((r) => !r.before.pending && !r.after.pending).flatMap((r) => Object.values(r[m].fields)).filter((x) => x !== 'n/a'); return { right: v.filter((x) => x === 'right').length, wrong: v.filter((x) => x === 'wrong').length, blank: v.filter((x) => x === 'blank').length }; };
  const both = rows.filter((r) => !r.before.pending && !r.after.pending);
  const B = tally(rows, 'before'), A = tally(rows, 'after');
  const fall = B.right - A.right;
  const moneyWrong = rows.flatMap((r) => (r.after.pending ? [] : MONEY.filter((f) => r.after.fields[f] === 'wrong').map((f) => `${r.id}: ${f} read wrong after the black-out${r.before.fields[f] === 'wrong' ? ' (also wrong before)' : ''}`)));
  const lostFields = both.flatMap((r) => Object.entries(r.before.fields).filter(([f, v]) => v === 'right' && r.after.fields[f] !== 'right').map(([f]) => `${r.id}: ${f} right before, ${r.after.fields[f] ?? 'missing'} after`));
  const plantedAll = rows.flatMap((r) => r.planted);
  const kindRow = (k: PlantedKind) => { const ps = plantedAll.filter((p) => p.kind === k); const m = ps.filter((p) => p.survivedModel !== null); return `| ${k} | ${ps.length} | ${ps.filter((p) => p.inOriginal).length} | ${ps.filter((p) => p.survivedLocal).length} | ${m.length ? `${m.filter((p) => p.survivedModel).length} of ${m.length}` : 'not recorded yet'} |`; };
  const total = usage.reduce((s, u) => s + (u.cost ?? 0), 0);
  // the hand-written parts of the report (the run totals, the token check, the explained changes) live in LOCAL-READ-MEASURE.notes.md, so a new run keeps them
  const notesFile = path.join(root, 'docs/records/LOCAL-READ-MEASURE.notes.md');
  const notes = fs.existsSync(notesFile) ? fs.readFileSync(notesFile, 'utf8') : '';
  const NOTES = { header: notes.split('<!-- header -->\n')[1]?.split('<!-- sections -->')[0]?.trim() ?? '', sections: notes.split('<!-- sections -->\n')[1]?.trim() ?? '' };
  const hinge = rows.filter((r) => r.after.pending && r.before.wouldSecond).map((r) => r.id);
  const VISION_USD = pending.rows().find((x) => x.task === VISION_READ_TASK)?.usdPerCall ?? 0.0219;
  const md = [
    `# Local reading measurement, round 4.1 (${REPORT_ONLY ? 'dry pass: replay only' : 'live'})`, '',
    ...(!REPORT_ONLY && NOTES.header ? [NOTES.header, ''] : []),   // the run totals belong to a live run's report only
    `Synthetic images only. ${rows.length} cases (${sets.map((s) => s.name).join(' + ')}), each read BEFORE (as sent before 4.1: images as they are, scanned PDFs as documents) and AFTER (the local reading step: OCR on our server, names, addresses and phones found blacked out; scanned PDF pages rendered to images), first and second reading. ${liveCallsLine(cap)}; cost from the usage log USD ${total.toFixed(4)} (cap USD ${CAP.usd})${haltNote(cap)}.`,
    plantedNote, '',
    '## The owner\'s rules',
    `- Fields right, overall, cases with both readings recorded (${both.length} of ${rows.length}): before ${B.right}, after ${A.right}: ${fall > 3 ? `**STOP: fields right fell by ${fall}, more than 3 (round 4.1 order). Report to the owner.**` : `${fall > 0 ? `a fall of ${fall} (the limit is 3)` : fall < 0 ? `up ${-fall}` : 'no change'}.`}`,
    `- Money fields read wrong after the black-out: ${moneyWrong.length ? `**${moneyWrong.length}: STOP**\n${moneyWrong.map((m) => `  - ${m}`).join('\n')}` : 'none'}.`, '',
    '## Fields right, wrong and blank', '', '| set | before right | before wrong | before blank | after right | after wrong | after blank |', '|---|---|---|---|---|---|---|',
    ...sets.map((s) => { const rs = rows.filter((r) => r.set === s.name); const b = tally(rs, 'before'), a = tally(rs, 'after'); return `| ${s.name} | ${b.right} | ${b.wrong} | ${b.blank} | ${a.right} | ${a.wrong} | ${a.blank} |`; }),
    `| all | ${B.right} | ${B.wrong} | ${B.blank} | ${A.right} | ${A.wrong} | ${A.blank} |`, '',
    'Fields right before and not right after (listed):', '', ...(lostFields.length ? lostFields.map((l) => `- ${l}`) : ['- none']), '',
    '## Planted items that survived the black-out, by kind', '',
    'Survived locally: the local OCR still reads the item in the blacked-out image. Survived by the model: the item is in the model\'s own answer to the blacked-out image, as recorded, before the gateway restores the placeholders it copied from the boxes (first and second reading).', '',
    '| kind | planted | OCR reads it in the original | survived locally | survived by the model |', '|---|---|---|---|---|', ...(plantedAll.length ? KINDS.map(kindRow) : ['| (no planted cases yet) | | | | |']), '',
    '## Names still readable, by kind', '', 'Names in scans are hidden where they can be read locally, not always. Hidden = the OCR reads it in the original and not in the blacked-out image, and its box was not cut; partly visible = its box was cut around a protected word (an amount, an id, a date: the owner\'s option 1, the figure stays visible); still readable = the rest.', '',
    '| kind | planted | hidden (blacked out, placeholder in the box) | partly visible (cut around a figure) | still readable in the image | in the model\'s own answer |', '|---|---|---|---|---|---|',
    ...(plantedAll.length ? KINDS.map((k) => { const ps = plantedAll.filter((p) => p.kind === k); const partly = ps.filter((p) => p.partly).length; const hidden = ps.filter((p) => !p.partly && p.inOriginal && !p.survivedLocal).length; const m = ps.filter((p) => p.survivedModel !== null); return `| ${k} | ${ps.length} | ${hidden} | ${partly} | ${ps.length - hidden - partly} | ${m.length ? m.filter((p) => p.survivedModel).length : 'not recorded yet'} |`; }) : ['| (no planted cases yet) | | | | | |']),
    ...(plantedAll.length ? [(() => { const partly = plantedAll.filter((p) => p.partly).length; const hidden = plantedAll.filter((p) => !p.partly && p.inOriginal && !p.survivedLocal).length; const m = plantedAll.filter((p) => p.survivedModel !== null); return `| all | ${plantedAll.length} | ${hidden} | ${partly} | ${plantedAll.length - hidden - partly} | ${m.length ? m.filter((p) => p.survivedModel).length : 'not recorded yet'} |`; })()] : []),
    ...(NOTES.sections ? [NOTES.sections, ''] : []),
    '## The placeholders written in the boxes', '', `How each placeholder was fitted (MIN ${11} px, never abbreviated): ${Object.entries(fitsAll).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}. inside = within the box; widened = the box widened over blank paper; two_lines = split at an underscore, the box grown over blank paper; over_neighbour = widened over a word that is not an amount, id or date; small = no room without crossing a word with a digit or another box, so the token is written smaller than 11 px (6 px at least); no_label = too small to label even at 6 px: blacked out with no token (the model cannot name it).`, '',
    '## Per case', '', '| case | set | before | after | blacked out (kinds, counts) | second reading after | recorded |', '|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.id} | ${r.set} | ${r.before.status} | ${r.after.status} | ${r.blackedOut} | ${r.after.second} | ${r.before.pending ? 'before pending' : 'before ok'}, ${r.after.pending ? 'after pending' : 'after ok'} |`), '',
    'The limit, stated: what the local reading cannot see (for example a name in a logo, a stamp or handwriting) may still reach the model.',
    ...(REPORT_ONLY ? pending.report('local-read-measure', CAP, `MAX_CALLS / MAX_USD; the client stops at USD ${STOP_AT_USD.toFixed(2)} spent`, [
      '', `**Second readings that depend on first readings not recorded yet:** up to ${hinge.length} more vision-read-second calls (${hinge.join(', ') || 'none'}): each case whose blacked-out first reading is not recorded yet and whose first reading before 4.1 led to a second reading. A dry pass cannot see them (a second reading is made only on a recorded first reading); at the vision-read average they add up to about USD ${(hinge.length * VISION_USD).toFixed(4)}.`,
      `**Expected total for one full run:** at most ${pending.total + hinge.length} calls, about USD ${((pending.rows().find((x) => x.task === VISION_READ_TASK)?.usd ?? 0) + (pending.rows().filter((x) => x.task === VISION_SECOND_TASK).reduce((a, x) => a + x.calls, 0) + hinge.length) * VISION_USD).toFixed(4)} (every call priced at the vision-read average of the earlier image runs, since vision-read-second has no earlier call), under the cap of USD ${CAP.usd}.`,
    ]) : []),
  ].join('\n');
  fs.writeFileSync(path.join(root, `docs/records/LOCAL-READ-MEASURE${REPORT_ONLY ? '.dry-pass' : ''}.md`), `${md}\n`);
  console.log(`\n${md.split('\n').slice(0, 24).join('\n')}`);
  endRun(cap);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
