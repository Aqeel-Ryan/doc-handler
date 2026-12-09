// THE PAID CHECK OF THE TEXT-PDF PATH (round 5.1b, decision 70; the owner's ruling of 9 Dec 2026: "run the paid check inside the batch cap. Accept when no money figure is wrong on the 15 table-heavy sheets").
// For each of the 15 synthetic rate sheets (fixtures/rate-sheets/<id>.pdf, truth: fixtures/rate-sheets/source/rate-sheets-15.json) up to 3 lanes with a truth rate are asked of THE PRODUCT'S READER
// THREE WAYS, and the answer is compared with the truth (right / wrong / blank per lane; a WRONG money figure is a hard stop, flagged first):
//   (a) TODAY'S TEXT: the sheet's plain text (each printed line, its pieces joined by three spaces), every page as text;
//   (b) THE WIRED PATH: what the product now sends (prepareImages with textPdfs 'send'; round 5.1b, second form after the first check: the page's plain text with, under it, the rebuilt table lines (each
//       figure with its own column header, the group headers once in a legend line) when the page's table is rebuilt with confidence; the plain text for a page with no table; and EVERY page as an image
//       through the black-out path when any page of the PDF needs one: one form per PDF);
//   (c) IMAGES: every page of the sheet rendered to an image and sent through the black-out path.
// THE READER AND THE PROMPT: the partner-quote reader of the partner's reply, `readPartnerQuoteFromImagesDetailed` (packages/vision/src/read.ts), task `vision-read`, prompt `vision-read-quote` (the one
// `makeReadImages` runs for a partner's reply that carries a PDF as attachment: IMAGE_EXT in packages/sourcing/src/service/replies.ts includes pdf). The same task, prompt and gateway for the three ways:
// only the pages' content differs. No prompt change. The lane is asked as the product asks it (`askedFor`: mode, equipment, the places); a lane is read ONE reading (no second reading).
// Sheets with no lane the reader's context can express (trucking: the lane modes are FCL, LCL and AIR) are left out and listed.
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/rate-sheet-read-check.ts   (dry pass: replays; no key, no call, no cost; the exact count of calls a recording run would make)
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/rate-sheet-read-check.ts   (the main session only, after the pre-flight)
import fs from 'node:fs';
import path from 'node:path';
import { renderPdfPage, pdfPageTexts } from '../../packages/filetext/src/index.ts';
import { loadEnv } from '../../packages/db/src/env.ts';
import { CassetteMissing, cassetteDir, createGateway, fixedDictionary, setUsageSink } from '../../packages/llm/src/index.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { prepareImages, readPartnerQuoteFromImagesDetailed, type Prepared } from '../../packages/vision/src/index.ts';
import { capOf, dropKeyOnDryPass, endRun, haltNote, liveCallsLine, PendingCalls, REPORT_ONLY, runClient } from './lib/recording.ts';
import { RATE_SHEETS_DIR, RATE_SHEETS_SOURCE, type Sheet, type SheetFigure } from './make-rate-sheets.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const CAP = capOf({ calls: 200, usd: 4.0 });
const STOP_AT_USD = Math.max(0, CAP.usd - 0.04);
type Way = 'today' | 'wired' | 'images';
/** WAYS=today,wired reads only those ways (the unseen set: (a) and (b)); LANES_PER_SHEET=1 reads one lane a sheet. */
const WAYS: Way[] = (process.env.WAYS ? process.env.WAYS.split(',') : ['today', 'wired', 'images']) as Way[];
const WAY_LABEL: Record<Way, string> = { today: '(a) today\'s text', wired: '(b) the wired path', images: '(c) images' };
type Verdict = 'right' | 'wrong' | 'blank' | 'pending';

export interface Lane { sheet: string; figure: SheetFigure; origin: string; destination: string; mode: 'FCL' | 'LCL' | 'AIR'; equipment: Record<string, unknown>; cargo: { weightKg: number | null; volumeCbm: number | null }; truth: number }

/** 1,450 / 1.250,00 / 4.20 as a number: a comma as the decimal sign only when it is the last separator and a dot is also there or two digits follow. */
export function parseAmount(v: string): number {
  const s = v.trim();
  if (/,\d{1,2}$/.test(s) && (s.includes('.') || /,\d{2}$/.test(s)) && !/,\d{3}(?!\d)/.test(s.slice(s.lastIndexOf(',')))) return Number(s.replace(/\./g, '').replace(',', '.'));
  return Number(s.replace(/,/g, ''));
}
const eqOf = (leaf: string): string | null => { const t = leaf.replace(/\s|’/g, '').replace(/'/g, ''); return /^(20|40|45)(GP|HC|RF|OT|FR)?$/i.test(t) ? (/^(20|40|45)$/.test(t) ? `${t}GP` : t.toUpperCase()) : null; };
const lane = (sheet: string, figure: SheetFigure, o: Omit<Lane, 'sheet' | 'figure' | 'truth'>): Lane => ({ sheet, figure, truth: parseAmount(figure.value), ...o });

/** The lanes of a sheet the reader's context can express, in the sheet's own order; null for a sheet it cannot (trucking). */
export function candidates(s: Sheet): Lane[] {
  const money = s.figures.filter((f) => f.kind === 'money' && f.where === 'cell');
  const fcl = (f: SheetFigure, origin: string, destination: string, type: string): Lane => lane(s.id, f, { origin, destination, mode: 'FCL', equipment: { type, container_type: type, count: 1 }, cargo: { weightKg: 18000, volumeCbm: null } });
  const out: Lane[] = [];
  for (const f of money) {
    const leaf = f.column.at(-1) ?? '', eq = eqOf(leaf);
    if (['rs01', 'rs05', 'rs08', 'rs10', 'rs12'].includes(s.id) && f.row.length === 2 && eq) out.push(fcl(f, f.row[0]!, f.row[1]!, eq));
    else if (s.id === 'rs03' && f.row.length === 3 && eq) out.push(fcl(f, f.row[0]!, f.row[1]!, eq));
    else if (s.id === 'rs06' && f.row[1] === 'Ocean freight' && eq) { const [o, d] = f.row[0]!.split(/\s+[–-]\s+/); if (o && d) out.push(fcl(f, o, d, eq)); }
    else if (s.id === 'rs13' && f.row.length === 3 && eq) out.push(fcl(f, f.row[1]!, f.row[2]!, eq));
    else if (s.id === 'rs14' && f.row.length === 1 && eq) out.push(fcl(f, 'Jebel Ali', f.row[0]!, eq));
    else if (s.id === 'rs11' && f.row.length === 1 && f.column[0] === 'Port of discharge') out.push(fcl(f, f.row[0]!, f.column[1]!, f.table.startsWith('40') ? '40HC' : '20GP'));
    else if (s.id === 'rs09' && f.column.at(-1) === 'Total all-in' && f.row.length === 2) out.push(fcl(f, f.row[0]!, f.row[1]!, '40RF'));
    else if (s.id === 'rs04' && f.column.at(-1) === 'Rate per W/M (USD)' && f.row.length === 2) out.push(lane(s.id, f, { origin: f.row[0]!, destination: f.row[1]!, mode: 'LCL', equipment: {}, cargo: { weightKg: 1500, volumeCbm: 3 } }));
    else if (s.id === 'rs02' && f.column.at(-1) === '+100 kg' && f.row.length === 2) out.push(lane(s.id, f, { origin: `${f.row[0]} (${f.row[1]})`, destination: 'Doha (DOH)', mode: 'AIR', equipment: {}, cargo: { weightKg: 150, volumeCbm: null } }));
    else if (s.id === 'rs15' && f.row.length === 1 && f.row[0] === '+100 kg' && f.column[0] === 'Destination') out.push(lane(s.id, f, { origin: 'Dubai (DXB)', destination: f.column[1]!, mode: 'AIR', equipment: {}, cargo: { weightKg: 150, volumeCbm: null } }));
  }
  return out;
}
const PORTS = new Set(['Shanghai', 'Ningbo', 'Qingdao', 'Shenzhen', 'Busan', 'Singapore', 'Nhava Sheva', 'Mundra', 'Jebel Ali', 'Hamad Port', 'Dammam', 'Jeddah', 'Sohar', 'Rotterdam', 'Hamburg', 'Antwerp', 'Genoa', 'Doha', 'Dubai', 'Riyadh', 'Port Klang', 'Hong Kong', 'Yantian', 'Tianjin', 'Xiamen', 'Colombo', 'Karachi', 'Chittagong', 'Valencia', 'Piraeus', 'Mersin', 'Kaohsiung', 'Chennai', 'Jakarta', 'Bangkok', 'Ho Chi Minh City']);
/**
 * The lanes of a sheet of a SET NOT SEEN BEFORE (RATE_SHEETS_SET set): found by the shape of the figures, not by the sheet's id: a money cell under an equipment header (20GP, 40HC, 20', ...) whose row
 * names (or whose row name and a port header over it) hold two known ports, origin first. Sheets with none are left out and listed. No sheet-specific rule: nothing here was tuned on these sheets.
 */
export function genericCandidates(s: Sheet): Lane[] {
  const out: Lane[] = [];
  for (const f of s.figures) {
    if (f.kind !== 'money' || f.where !== 'cell') continue;
    const eq = eqOf(f.column.at(-1) ?? '');
    if (!eq) continue;
    const ports = [...f.row, ...f.column.slice(0, -1)].filter((x) => PORTS.has(x));
    if (ports.length < 2) continue;
    out.push(lane(s.id, f, { origin: ports[0]!, destination: ports[1]!, mode: 'FCL', equipment: { type: eq, container_type: eq, count: 1 }, cargo: { weightKg: 18000, volumeCbm: null } }));
  }
  return out;
}
/** Up to three lanes spread over the sheet's candidates (first, middle, last), each place pair once. */
export function pick(cs: Lane[], n = 3): Lane[] {
  const seen = new Set<string>();
  const u = cs.filter((l) => { const k = `${l.origin}|${l.destination}|${JSON.stringify(l.equipment)}`; if (seen.has(k)) return false; seen.add(k); return true; });
  if (n === 1) return u.length ? [u[Math.floor(u.length / 2)]!] : [];
  if (u.length <= 3) return u;
  return [u[0]!, u[Math.floor(u.length / 2)]!, u.at(-1)!];
}

async function main(): Promise<void> {
  if (!REPORT_ONLY) loadEnv();
  dropKeyOnDryPass();
  process.env.SPOT_OCR_REPLAY_DIR ??= path.join(root, 'fixtures/ocr-replay');   // the OCR of the synthetic page images replays (the recording is made once, keyed by their bytes)
  if (!REPORT_ONLY && (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY)) { console.error('Set SPOT_RECORD=1 with the key in .env, or REPORT_ONLY=1.'); process.exitCode = 2; return; }
  const sheets = JSON.parse(fs.readFileSync(RATE_SHEETS_SOURCE, 'utf8')) as Sheet[];
  const usage: Array<{ cost: number | null }> = [];
  setUsageSink((e) => { usage.push({ cost: e.cost }); });
  const capped = runClient({ calls: CAP.calls, usd: STOP_AT_USD });
  const pending = new PendingCalls();
  const gw = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: REPORT_ONLY ? 'replay' : 'fill', client: capped.client, dir: cassetteDir() });
  const left: string[] = [];
  const missingBy: Record<Way, Set<string>> = { today: new Set(), wired: new Set(), images: new Set() };
  const rows: Array<{ lane: Lane; way: Way; v: Verdict; got: string }> = [];
  for (const s of sheets) {
    const lanes = pick(process.env.RATE_SHEETS_SET ? genericCandidates(s) : candidates(s), Number(process.env.LANES_PER_SHEET) || 3);
    if (!lanes.length) { left.push(`${s.id} (${s.title.split(' - ')[0]}): no lane the reader's context can express${process.env.RATE_SHEETS_SET ? ' (found by the shape of the figures)' : ''}`); continue; }
    const bytes = new Uint8Array(fs.readFileSync(path.join(RATE_SHEETS_DIR, `${s.id}.pdf`)));
    const att = { id: s.id, filename: `${s.id}.pdf`, mime: 'application/pdf', bytes };
    const per = await pdfPageTexts(bytes, 20);
    const prepared: Record<Way, Prepared> = {
      today: { files: [{ id: s.id, filename: att.filename, kind: 'pdf', pages: per.pages, images: [], pageText: per.perPage.filter((p) => p.hasText).map((p) => ({ page: p.page, text: p.text })) }], results: [{ id: s.id, filename: att.filename, status: 'read', reason: null, kind: 'pdf', pages: per.pages }], reads: 0 },
      wired: await prepareImages([att], { textPdfs: 'send' }),
      images: await prepareImages(await Promise.all(Array.from({ length: per.pages }, async (_, i) => ({ id: `${s.id}-${i + 1}`, filename: `${s.id}-p${i + 1}.jpg`, mime: 'image/jpeg', bytes: await renderPdfPage(bytes, i + 1) })))),
    };
    for (const l of lanes) for (const way of WAYS) {
      pending.caseId = `${l.sheet} ${way}`;
      let missing = false;
      const reader = {
        id: gw.id, get failures() { return gw.failures; },
        async readJson(t: Parameters<typeof gw.readJson>[0]) {
          if (REPORT_ONLY && await pending.note(gw, t, `${l.sheet}/${way}`)) { missing = true; const f = await gw.cassetteFileOf(t); if (f) missingBy[way].add(f); }
          return gw.readJson(t);
        },
      };
      const ctx = { reader, today: new Date('2026-12-01T00:00:00Z'), places: { origin: { locode: null, names: [l.origin] }, destination: { locode: null, names: [l.destination] }, codeOf: () => null }, lane: { mode: l.mode, equipment: l.equipment }, incoterm: null, cargo: l.cargo };
      let v: Verdict = 'blank', got = '';
      try {
        const r = await readPartnerQuoteFromImagesDetailed(prepared[way], reader as never, ctx as never);
        if (REPORT_ONLY && missing) { /* not recorded: no verdict */ }
        else if (r.result.kind === 'quote') { got = `${r.result.currency} ${r.result.unit_amount}`; v = Math.abs(r.result.unit_amount - l.truth) < 0.006 ? 'right' : 'wrong'; }
        else got = r.result.kind === 'options' ? `options (${r.result.options.map((o) => o.unit_amount).join(', ')})` : r.result.kind === 'unreadable' ? `unreadable (${r.result.reason.slice(0, 60)})` : r.result.kind;
      } catch (e) { if (e instanceof CassetteMissing) { v = 'pending'; got = 'not recorded yet'; } else throw e; }
      if (REPORT_ONLY && missing) { v = 'pending'; got = 'not recorded yet'; }
      rows.push({ lane: l, way, v, got });
      process.stdout.write(`${l.sheet} ${way.padEnd(6)} ${l.origin} > ${l.destination} ${String(l.figure.column.at(-1))}: truth ${l.truth} read ${got || '-'} ${v}  [USD ${capped.stats.spent.toFixed(4)}]\n`);
    }

  }
  const tally = (rs: typeof rows) => ({ right: rs.filter((r) => r.v === 'right').length, wrong: rs.filter((r) => r.v === 'wrong').length, blank: rs.filter((r) => r.v === 'blank').length, pending: rs.filter((r) => r.v === 'pending').length });
  const wrongs = rows.filter((r) => r.v === 'wrong');
  const total = usage.reduce((a, u) => a + (u.cost ?? 0), 0);
  const md = [
    `# Rate sheets read by the product's reader, three ways (round 5.1b${REPORT_ONLY ? ', dry pass: replay only' : ', live'})`, '',
    `The partner-quote reader of a partner's reply (\`readPartnerQuoteFromImagesDetailed\`, task \`vision-read\`, prompt \`vision-read-quote\`; no prompt change), one reading a lane, on ${new Set(rows.map((r) => r.lane.sheet)).size} of the 15 sheets (${rows.length / WAYS.length} lanes, each read three ways). ${liveCallsLine(capped.stats)}; cost from the usage log USD ${total.toFixed(4)} (cap USD ${CAP.usd})${haltNote(capped.stats)}.`, '',
    `**Hard stop: wrong money figures: ${wrongs.length}.**${wrongs.length ? ' STOP, reported to the owner:' : ''}`, ...wrongs.map((r) => `- ${r.lane.sheet} ${WAY_LABEL[r.way]}: ${r.lane.origin} > ${r.lane.destination} ${r.lane.figure.column.at(-1)}: truth ${r.lane.truth}, read ${r.got}`), '',
    '| way | right | wrong | blank | not recorded yet |', '|---|---|---|---|---|', ...WAYS.map((w) => { const t = tally(rows.filter((r) => r.way === w)); return `| ${WAY_LABEL[w]} | ${t.right} | ${t.wrong} | ${t.blank} | ${t.pending} |`; }), '',
    '## By sheet (right / wrong / blank / not recorded: (a) | (b) | (c))', '', '| sheet | lanes | (a) today\'s text | (b) the wired path | (c) images |', '|---|---|---|---|---|',
    ...sheets.filter((s) => rows.some((r) => r.lane.sheet === s.id)).map((s) => { const rs = rows.filter((r) => r.lane.sheet === s.id); const f = (w: Way) => { const t = tally(rs.filter((r) => r.way === w)); return `${t.right} / ${t.wrong} / ${t.blank} / ${t.pending}`; }; return `| ${s.id} | ${rs.length / WAYS.length} | ${f('today')} | ${f('wired')} | ${f('images')} |`; }), '',
    '## Left out', '', ...(left.length ? left.map((l) => `- ${l}`) : ['- none']), '',
    '## Every lane', '', '| sheet | lane | truth | (a) | (b) | (c) |', '|---|---|---|---|---|---|',
    ...[...new Set(rows.map((r) => `${r.lane.sheet}|${r.lane.origin}|${r.lane.destination}|${r.lane.figure.column.at(-1)}`))].map((k) => { const rs = rows.filter((r) => `${r.lane.sheet}|${r.lane.origin}|${r.lane.destination}|${r.lane.figure.column.at(-1)}` === k); const c = (w: Way) => { const r = rs.find((x) => x.way === w); return r ? `${r.got || '-'} ${r.v}` : 'not read'; }; const l = rs[0]!.lane; return `| ${l.sheet} | ${l.origin} > ${l.destination} (${String(l.figure.column.at(-1))}) | ${l.truth} | ${c('today')} | ${c('wired')} | ${c('images')} |`; }), '',
    ...(REPORT_ONLY ? pending.report('rate-sheet-read-check', CAP, `MAX_CALLS / MAX_USD; the client stops at USD ${STOP_AT_USD.toFixed(2)} spent`, ['', `Calls by way (a request that two ways share, for example a page sent as an image in (b) and in (c), is recorded once): (a) ${missingBy.today.size}, (b) ${missingBy.wired.size}, (c) ${missingBy.images.size}; distinct in all ${new Set([...missingBy.today, ...missingBy.wired, ...missingBy.images]).size}.`, 'The expected cost uses the vision-read average of the earlier image runs (USD 0.0219 a call); a call with no image (the text ways) costs less, so it is an upper bound.']) : []),
  ].join('\n');
  fs.writeFileSync(path.join(root, `docs/records/RATE-SHEET-READ-CHECK${process.env.RATE_SHEETS_SET ? `-${process.env.RATE_SHEETS_SET.replace('rate-sheets-', '').toUpperCase()}` : ''}${REPORT_ONLY ? '.dry-pass' : ''}.md`), `${md}\n`);
  console.log(`\n${md.split('\n').slice(0, 14).join('\n')}`);
  endRun(capped.stats);
  if (wrongs.length) process.exitCode = 4;
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
