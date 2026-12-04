// THE IMAGE RECORDING RUN. Calls the live model on SYNTHETIC images (fixtures/image-cases) through the real vision readers and writes cassettes + a per-field report.
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-image-cases.ts   (the key is read from .env; never printed)
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/record-image-cases.ts   (replays cassettes; no key, no call, no cost)
// Hard cap: 80 calls or USD 1.50. One call per case (all of a case's files in one request, as the product does).
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../packages/db/src/env.ts';
import { anthropicClient, cappedClient, cassetteDir, ClaudeJsonReader, setUsageSink, type CapStats } from '../../packages/llm/src/index.ts';
import { readEnquiryFromImagesDetailed, readPartnerQuoteFromImagesDetailed } from '../../packages/vision/src/index.ts';
import { IMAGE_CASES } from '../../fixtures/image-cases/index.ts';
import type { ImageCase } from '../../fixtures/image-cases/types.ts';

const CAP = { calls: 80, usd: 1.5 };
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const reportOnly = process.env.REPORT_ONLY === '1';
const usage: Array<{ task: string; status: string; cost: number | null }> = [];
type V = 'right' | 'wrong' | 'blank' | 'n/a';
const near = (a: number, b: number) => Math.abs(a - b) < 0.006;

interface Row { id: string; group: string; kind: string; status: string; got: string; fields: Record<string, V>; calls: number; cost: number; notes: string[]; wrongAccepted: string[] }

async function main() {
  if (!reportOnly) { loadEnv(); if (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY) { console.error('Set SPOT_RECORD=1 with the key in .env, or REPORT_ONLY=1.'); process.exitCode = 2; return; } }
  setUsageSink((e) => { usage.push({ task: e.task, status: e.status, cost: e.cost }); });
  const capped = cappedClient(anthropicClient(process.env.ANTHROPIC_API_KEY ?? 'unused'), { maxCalls: CAP.calls, maxUsd: CAP.usd });
  const cap: CapStats = capped.stats;
  const reader = new ClaudeJsonReader({ mode: reportOnly ? 'replay' : 'fill', client: capped.client, dir: cassetteDir() });
  const rows: Row[] = [];
  for (const c of IMAGE_CASES as ImageCase[]) {
    const files = c.files.map((f, i) => ({ id: `${c.id}-${i}`, filename: path.basename(f), mime: c.mimeTypes[i] ?? 'image/png', bytes: new Uint8Array(fs.readFileSync(path.join(root, 'fixtures/image-cases', f))) }));
    const costBefore = usage.reduce((s, u) => s + (u.cost ?? 0), 0), callsBefore = cap.calls;
    const row: Row = { id: c.id, group: c.group, kind: c.truth.kind, status: '', got: '', fields: {}, calls: 0, cost: 0, notes: [], wrongAccepted: [] };
    if (cap.capHit) { row.status = 'cap'; rows.push(row); continue; }
    const today = new Date(`${c.lane.today}T00:00:00Z`);
    if (c.truth.kind === 'customer_rfq') {
      const r = await readEnquiryFromImagesDetailed(files, reader, { today });
      row.status = r.result.kind; row.notes.push(...r.result.notes);
      const t = c.truth.rfq!;
      if (r.result.kind === 'read') {
        const f = r.result.read.facts as Record<string, unknown>;
        const parties = Object.fromEntries(r.result.read.parties.map((p) => [p.role, p.name]));
        const has = (a: unknown, b: string | null) => (b === null ? (a ? 'wrong' : 'right') : !a ? 'blank' : String(a).toLowerCase().includes(b.toLowerCase().split(',')[0]!.trim()) || b.toLowerCase().includes(String(a).toLowerCase()) ? 'right' : 'wrong') as V;
        row.fields = {
          mode: !f.mode ? 'blank' : f.mode === t.mode ? 'right' : 'wrong',
          origin: has(f.originText, t.origin), destination: has(f.destText, t.destination),
          equipment: t.equipment === null ? 'n/a' : !f.containerType ? 'blank' : String(f.containerType).toLowerCase().includes(t.equipment.type.toLowerCase().replace(/\s/g, '')) && Number(f.containerCount) === t.equipment.count ? 'right' : 'wrong',
          goods: has(f.goods, t.goods), weight_kg: t.weight_kg === null ? (f.weightKg ? 'wrong' : 'right') : !f.weightKg ? 'blank' : near(Number(f.weightKg), t.weight_kg) ? 'right' : 'wrong',
          incoterm: has(f.incoterm, t.incoterm), ready_date: has(f.readyDate, t.ready_date),
          consignee: has(parties.consignee, t.consignee), shipper: has(parties.shipper, t.shipper), notify: has(parties.notify, t.notify),
        };
        row.got = `${f.mode ?? '-'} ${f.originText ?? '-'}→${f.destText ?? '-'} ${f.containerCount ?? ''}x${f.containerType ?? ''}`;
      } else row.got = r.result.kind === 'unreadable' ? r.result.reason : r.result.kind === 'capped' ? r.result.message : 'none';
      row.calls = cap.calls - callsBefore;
    } else {
      const r = await readPartnerQuoteFromImagesDetailed(files, reader, { reader, today, lane: { mode: c.lane.mode, equipment: c.lane.equipment }, incoterm: c.lane.incoterm, cargo: c.lane.cargo });
      const res = r.result; row.status = res.kind; row.notes.push(...r.notes);
      const t = c.truth;
      if (t.kind !== 'partner_rate') {   // negatives: the right answer is "cannot read / not a quote"
        row.fields = { not_accepted: res.kind === 'quote' || res.kind === 'options' ? 'wrong' : 'right' };
        if (res.kind === 'quote' || res.kind === 'options') row.wrongAccepted.push(`accepted a ${res.kind} from a ${t.kind} image`);
      } else if (res.kind === 'quote') {
        const co = res.coverage;
        row.fields = {
          outcome: t.outcome === 'quote' ? 'right' : 'wrong', currency: res.currency === t.currency ? 'right' : 'wrong', unit: res.unit === t.unit ? 'right' : 'wrong',
          amount: t.unit_amount === undefined ? 'n/a' : near(res.unit_amount, t.unit_amount) ? 'right' : 'wrong',
          transit: t.transit_days == null ? (res.transit_days ? 'wrong' : 'right') : res.transit_days == null ? 'blank' : res.transit_days === t.transit_days ? 'right' : 'wrong',
          validity: t.valid_until == null ? (res.valid_until ? 'wrong' : 'right') : !res.valid_until ? 'blank' : res.valid_until === t.valid_until ? 'right' : 'wrong',
          routing: t.routing == null ? (res.routing ? 'wrong' : 'right') : !res.routing ? 'blank' : res.routing === t.routing ? 'right' : 'wrong',
          coverage: !t.coverage ? (co?.covers_to || co?.limited ? 'wrong' : 'right') : !co ? 'blank' : (co.covers_to ?? null) === (t.coverage.covers_to ?? null) && !!co.limited === false ? 'right' : 'wrong',
          warnings: t.warnings ? (res.warnings.length ? 'right' : 'blank') : res.warnings.length ? 'wrong' : 'right',
        };
        row.got = `${res.currency} ${res.unit_amount} ${res.unit} transit=${res.transit_days} valid=${res.valid_until} routing=${res.routing}`;
        if (res.confidence !== 'unsure' || !res.readFromImage) row.wrongAccepted.push('image read not marked unsure / from image');
      } else if (res.kind === 'options') {
        row.fields = { outcome: t.outcome === 'options' ? 'right' : 'blank', amount: 'blank' };
        row.got = `options (${res.options.length}) ${res.reason ?? ''}`;
        if (t.unit_amount !== undefined && res.options.some((o) => near(o.unit_amount, t.unit_amount!))) row.fields.amount = 'right';
      } else if (res.kind === 'declined') { row.fields = { outcome: t.outcome === 'declined' ? 'right' : 'wrong' }; row.got = 'declined'; }
      else { row.fields = { outcome: t.outcome === 'unreadable' ? 'right' : 'blank' }; row.got = res.kind === 'unreadable' ? res.reason : res.message; }
      if (res.kind === 'quote') for (const [f, v] of Object.entries(row.fields)) if (v === 'wrong' && ['amount', 'currency', 'unit', 'routing', 'coverage'].includes(f)) row.wrongAccepted.push(`${f} read wrong and stored (it waits for a person to confirm: the confirmation panel is the only flag)`);
      row.calls = cap.calls - callsBefore;
    }
    row.cost = usage.reduce((s, u) => s + (u.cost ?? 0), 0) - costBefore;
    rows.push(row);
    process.stdout.write(`${c.id.padEnd(30)} ${c.truth.kind.padEnd(13)} ${row.status.padEnd(10)} ${row.got.slice(0, 60)}  [calls ${cap.calls}, USD ${cap.spent.toFixed(4)}]\n`);
  }
  const fields = ['outcome', 'currency', 'unit', 'amount', 'transit', 'validity', 'routing', 'coverage', 'warnings', 'mode', 'origin', 'destination', 'equipment', 'goods', 'weight_kg', 'incoterm', 'ready_date', 'consignee', 'shipper', 'notify', 'not_accepted'];
  const tally = (rs: Row[]) => fields.map((f) => { const v = rs.map((r) => r.fields[f]).filter((x) => x && x !== 'n/a'); return v.length ? `| ${f} | ${v.filter((x) => x === 'right').length} | ${v.filter((x) => x === 'wrong').length} | ${v.filter((x) => x === 'blank').length} |` : null; }).filter(Boolean);
  const groups = [...new Set(rows.map((r) => r.group))];
  const total = usage.reduce((s, u) => s + (u.cost ?? 0), 0), liveCalls = cap.calls;
  const md = [
    `# Image recording run (${reportOnly ? 'replay' : 'live'})`, '',
    `Synthetic images only (fixtures/image-cases), ${rows.length} cases, ${IMAGE_CASES.reduce((s, c) => s + c.files.length, 0)} files. Live calls: ${liveCalls} (cap ${CAP.calls}); cost from the usage log USD ${total.toFixed(4)} (cap ${CAP.usd}).`,
    liveCalls ? `Cost per image file: USD ${(total / IMAGE_CASES.reduce((s, c) => s + c.files.length, 0)).toFixed(4)} (average over all files); per call USD ${(total / liveCalls).toFixed(4)}.` : '',
    '', '## Per field (all cases)', '', '| field | right | wrong | blank |', '|---|---|---|---|', ...tally(rows), '',
    ...groups.flatMap((g) => [`### ${g}`, '', '| field | right | wrong | blank |', '|---|---|---|---|', ...tally(rows.filter((r) => r.group === g)), '']),
    '## Per case', '', '| case | group | read as | got | cost USD |', '|---|---|---|---|---|', ...rows.map((r) => `| ${r.id} | ${r.group} | ${r.status} | ${r.got.replace(/\|/g, '/').slice(0, 90)} | ${r.cost.toFixed(4)} |`), '',
    '## Wrong values with nothing to flag them', '', ...(rows.flatMap((r) => r.wrongAccepted.map((w) => `- ${r.id}: ${w}`)).length ? rows.flatMap((r) => r.wrongAccepted.map((w) => `- ${r.id}: ${w}`)) : ['none']), '',
    'Every image-read quote or RFQ is marked "Read from an image", is unsure, is never suggested, and cannot be chosen (or start partner requests) until a person confirms it: the confirmation panel is the safeguard for a wrong value.',
  ].join('\n');
  fs.writeFileSync(path.join(root, `docs/records/IMAGE-RECORDING-${reportOnly ? 'REPLAY' : 'RUN'}.md`), `${md}\n`);
  console.log(`\n${md.split('\n').slice(0, 40).join('\n')}`);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
