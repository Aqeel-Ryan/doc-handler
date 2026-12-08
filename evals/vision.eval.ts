// vision-read: every synthetic image case (fixtures/image-cases, IMAGE-CASES: photos, scans, merged cells, image-only PDFs, English AND Arabic rate sheets and enquiries) through the real vision readers with the recorded model.
// Score = fields read right / fields compared, over all cases (the per-field verdicts of tools/scripts/record-image-cases.ts, same rules). Place names are compared as words here (no UN/LOCODE table, no database).
import fs from 'node:fs';
import path from 'node:path';
import { prepareImages, quoteArithmetic, readEnquiryFromImagesDetailed, readPartnerQuoteFromImagesDetailed, secondReadingOfEnquiry, secondReadingOfQuote, TWO_READINGS_KEY } from '../packages/vision/src/index.ts';
import { IMAGE_CASES } from '../fixtures/image-cases/index.ts';
import type { ImageCase } from '../fixtures/image-cases/types.ts';
import { pendingNote, replayReader, type Eval } from './lib.ts';

type V = 'right' | 'wrong' | 'blank' | 'n/a';
const near = (a: number, b: number) => Math.abs(a - b) < 0.006;
const GOODS: Record<string, string> = { 'بلاط': 'tiles', 'سيراميك': 'ceramic' };
const words = (s: string) => s.toLowerCase().split(/[\s,]+/).filter(Boolean).map((w) => GOODS[w] ?? w);
const sameGoods = (a: string, b: string) => { const x = words(a), y = words(b); const [s, l] = x.length <= y.length ? [x, y] : [y, x]; return s.every((w) => l.includes(w)); };
const containerOf = (eq: Record<string, unknown>) => ({ ...eq, ...(typeof eq.type === 'string' ? { container_type: eq.type } : {}) });
const root = path.resolve(import.meta.dirname, '..');

export const evals: Eval[] = [{
  name: 'vision-read', task: 'vision-read', what: 'image readers: fields right over all image cases (EN + AR)',
  async run() {
    const { reader } = replayReader();
    let right = 0, total = 0, failedCases = 0, pending = 0;
    const count = (f: Record<string, V>) => { for (const v of Object.values(f)) if (v !== 'n/a') { total++; if (v === 'right') right++; } };
    for (const c of IMAGE_CASES as ImageCase[]) {
      const files = c.files.map((f, i) => ({ id: `${c.id}-${i}`, filename: path.basename(f), mime: c.mimeTypes[i] ?? 'image/png', bytes: new Uint8Array(fs.readFileSync(path.join(root, 'fixtures/image-cases', f))) }));
      const today = new Date(`${c.lane.today}T00:00:00Z`);
      const t = c.truth;
      reader.reset();
      const before = { right, total };
      try {
        if (t.kind === 'customer_rfq') {
          const r = await readEnquiryFromImagesDetailed(files, reader, { today });
          if (r.result.kind !== 'read') { if (reader.missing) pending++; else total += 1; continue; }   // a missing recording is pending, not a miss (the check at the end of the loop is skipped here)
          const f = r.result.read.facts as Record<string, unknown>;
          const parties = Object.fromEntries(r.result.read.parties.map((p) => [p.role, p.name]));
          const q = t.rfq!;
          const has = (a: unknown, b: string | null): V => (b === null ? (a ? 'wrong' : 'right') : !a ? 'blank' : String(a).toLowerCase().includes(b.toLowerCase().split(',')[0]!.trim()) || b.toLowerCase().includes(String(a).toLowerCase()) ? 'right' : 'wrong');
          const goods = (a: unknown, b: string | null): V => (!a || b === null ? has(a, b) : sameGoods(String(a), b) ? 'right' : has(a, b));
          count({
            mode: !f.mode ? 'blank' : f.mode === q.mode ? 'right' : 'wrong', origin: has(f.originText, q.origin), destination: has(f.destText, q.destination),
            equipment: q.equipment === null ? 'n/a' : !f.containerType ? 'blank' : String(f.containerType).toLowerCase().includes(q.equipment.type.toLowerCase().replace(/\s/g, '')) && Number(f.containerCount) === q.equipment.count ? 'right' : 'wrong',
            goods: goods(f.goods, q.goods), weight_kg: q.weight_kg === null ? (f.weightKg ? 'wrong' : 'right') : !f.weightKg ? 'blank' : near(Number(f.weightKg), q.weight_kg) ? 'right' : 'wrong',
            incoterm: has(f.incoterm, q.incoterm), ready_date: has(f.readyDate, q.ready_date), consignee: has(parties.consignee, q.consignee), shipper: has(parties.shipper, q.shipper), notify: has(parties.notify, q.notify),
          });
        } else {
          const r = await readPartnerQuoteFromImagesDetailed(files, reader, { reader, today, places: { origin: { locode: null, names: [c.lane.origin] }, destination: { locode: null, names: [c.lane.destination] }, codeOf: () => null }, lane: { mode: c.lane.mode, equipment: containerOf(c.lane.equipment) }, incoterm: c.lane.incoterm, cargo: c.lane.cargo });
          const res = r.result;
          if (t.kind !== 'partner_rate') count({ not_accepted: res.kind === 'quote' || res.kind === 'options' ? 'wrong' : 'right' });
          else if (res.kind === 'quote') {
            const co = res.coverage;
            count({
              outcome: t.outcome === 'quote' ? 'right' : 'wrong', currency: res.currency === t.currency ? 'right' : 'wrong', unit: res.unit === t.unit ? 'right' : 'wrong',
              amount: t.unit_amount === undefined ? 'n/a' : near(res.unit_amount, t.unit_amount) ? 'right' : 'wrong',
              transit: t.transit_days == null ? (res.transit_days ? 'wrong' : 'right') : res.transit_days == null ? 'blank' : res.transit_days === t.transit_days ? 'right' : 'wrong',
              validity: t.valid_until == null ? (res.valid_until ? 'wrong' : 'right') : !res.valid_until ? 'blank' : res.valid_until === t.valid_until ? 'right' : 'wrong',
              routing: t.routing == null ? (res.routing ? 'wrong' : 'right') : !res.routing ? 'blank' : res.routing === t.routing ? 'right' : 'wrong',
              coverage: !t.coverage ? (co?.covers_to || co?.limited ? 'wrong' : 'right') : !co ? 'blank' : (co.covers_to ?? null) === (t.coverage.covers_to ?? null) && !co.limited ? 'right' : 'wrong',
              warnings: t.warnings ? (res.warnings.length ? 'right' : 'blank') : res.warnings.length ? 'wrong' : 'right',
            });
          } else if (res.kind === 'options') count({ outcome: t.outcome === 'options' ? 'right' : 'blank', amount: t.unit_amount !== undefined && res.options.some((o) => near(o.unit_amount, t.unit_amount!)) ? 'right' : 'blank' });
          else if (res.kind === 'declined') count({ outcome: t.outcome === 'declined' ? 'right' : 'wrong' });
          else count({ outcome: t.outcome === 'unreadable' ? 'right' : 'blank' });
        }
      } catch { if (!reader.missing) { failedCases++; total += 1; } }
      if (reader.missing) { right = before.right; total = before.total; pending++; }   // no cassette for this case's shielded text: pending re-record, not scored
    }
    return { passed: right, total, note: pendingNote(pending, `${IMAGE_CASES.length - pending} cases${failedCases ? `, ${failedCases} failed` : ''}`) };
  },
}, {
  // Round 4.0: the SECOND READING (task vision-read-second). Each figure the panel shows is a case: the flag is right when the two readings DIFFER where the first reading is wrong (or blank where the truth has a
  // value), and AGREE where the first reading is right. A case with no recording of its second reading is pending re-record (the main session records it, W6). The first reading's own scores are the eval above.
  name: 'vision-second-read', task: 'vision-read-second', what: 'second image reading: "Two readings differ" exactly where the first reading is wrong (figures the panel shows)',
  async run() {
    const { reader } = replayReader();
    let right = 0, total = 0, pending = 0;
    for (const c of IMAGE_CASES as ImageCase[]) {
      const files = c.files.map((f, i) => ({ id: `${c.id}-${i}`, filename: path.basename(f), mime: c.mimeTypes[i] ?? 'image/png', bytes: new Uint8Array(fs.readFileSync(path.join(root, 'fixtures/image-cases', f))) }));
      const today = new Date(`${c.lane.today}T00:00:00Z`);
      const t = c.truth;
      reader.reset();
      try {
        if (t.kind === 'customer_rfq') {
          const first = await readEnquiryFromImagesDetailed(files, reader, { today });
          if (first.result.kind !== 'read') continue;
          const before = reader.missing;
          const s2 = await secondReadingOfEnquiry(await prepareImages(files), reader, { today }, first);
          if (reader.missing > before) { pending++; continue; }
          if (s2.result.kind !== 'read') continue;
          const q = t.rfq!;
          const truth: Record<string, unknown> = { weight_kg: q.weight_kg, ready_date: q.ready_date, container_count: q.equipment?.count ?? null };
          for (const f of s2.result.read.fields) {
            if (!(f.name in truth) || truth[f.name] == null) continue;
            const firstRight = typeof truth[f.name] === 'number' ? near(Number(f.value), Number(truth[f.name])) : String(f.value) === String(truth[f.name]);
            total++; if ((f.readings === 'differ') === !firstRight) right++;
          }
        } else if (t.kind === 'partner_rate') {
          const ctx = { reader, today, places: { origin: { locode: null, names: [c.lane.origin] }, destination: { locode: null, names: [c.lane.destination] }, codeOf: () => null }, lane: { mode: c.lane.mode, equipment: containerOf(c.lane.equipment) }, incoterm: c.lane.incoterm, cargo: c.lane.cargo };
          const first = await readPartnerQuoteFromImagesDetailed(files, reader, ctx);
          if (first.result.kind !== 'quote' || quoteArithmetic(first.result).rate) continue;
          const before = reader.missing;
          const s2 = await secondReadingOfQuote(await prepareImages(files), reader, ctx, first);
          if (reader.missing > before) { pending++; continue; }
          if (s2.result.kind !== 'quote') continue;
          const two = s2.result.evidence[TWO_READINGS_KEY];
          if (!two) continue;   // no usable second answer: no mark, nothing to score
          const differ = new Set(two === 'agree' ? [] : two.split(','));
          const r = s2.result;
          const checks: Array<[string, boolean | null]> = [
            ['unit_amount', t.unit_amount === undefined ? null : near(r.unit_amount, t.unit_amount)],
            ['transit_days', t.transit_days == null ? null : r.transit_days === t.transit_days],
            ['valid_until', t.valid_until == null ? null : r.valid_until === t.valid_until],
          ];
          for (const [f, firstRight] of checks) { if (firstRight === null) continue; total++; if (differ.has(f) === !firstRight) right++; }
        }
      } catch { if (!reader.missing) total += 1; else pending++; }
    }
    return { passed: right, total, note: pendingNote(pending, `${IMAGE_CASES.length} image cases`) };
  },
}];
