import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPortResolver, saveCompanyAlias } from '@spot/kernel';
import { ownerDb } from '../../../tools/dev/testkit.ts';
import { addPlaces, appDb, cleanup, mkRfq, NOW, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { listQuotes } from '@spot/sourcing/service';
import { runComparison } from '../../quoting/src/service/index.ts';
import type { Mode } from '@spot/sourcing';
import type { Tx } from '@spot/db';
import { activateSheet, createSheet, discardDraft, getSheet, listSheets, previewSheet, RatesError, sheetQuotesFor, type SheetInput } from '../src/service/index.ts';

const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => {
  // the app role may not delete a quote; the owner role (still scoped to the company by row-level security) clears the sheet quotes and sheets, so the shared test places can be removed
  for (const t of worlds) await withTenant(ownerDb(), t, async (tx) => { await tx.query(`DELETE FROM partner_quote WHERE sheet_line_id IS NOT NULL`); await tx.query(`DELETE FROM rate_sheet`); }).catch((e) => console.error('CLEANUP sheets', e.message));
  await cleanup(worlds);
});
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;

const H = 'type,origin,destination,equipment,basis,rate,minimum,break_from_kg,transit_days,label,section,applies_to,scope,from_country,to_country,carrier';
const csv = (...rows: string[]) => [H, ...rows].join('\n');
const sheet = (name: string, mode: string, rows: string[], more: Partial<SheetInput> = {}): SheetInput => ({ name, mode, currency: 'USD', csv: csv(...rows), validFrom: '2026-01-01', validTo: '2027-06-30', ...more });
async function activeSheet(tx: Tx, w: World, input: SheetInput) {
  const s = await createSheet(tx, actor(w), input);
  return activateSheet(tx, actor(w), s.id, { today: '2026-11-12' });
}
async function rfqOf(tx: Tx, w: World, mode: Mode, extra: Record<string, unknown> = {}, lane: Record<string, unknown> = {}) {
  const r = await mkRfq(tx, w, mode, { lane: lane as never, extra: { incoterm: 'FOB', customerRole: 'buyer', ...extra } });
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [r.id]);
  return r;
}
const sheetQuotes = (tx: Tx, rfqId: string) => listQuotes(tx, rfqId).then((q) => q.filter((x) => x.source === 'sheet'));

describe('reading a sheet: places go through the resolver of RFQs', () => {
  it('an unknown and an ambiguous place are problems on their line with suggestions; nothing is guessed; an alias resolves it; the preview writes nothing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rows = ['rate,Shanghai,QAHMD,40HC,per container,2400,,,24,Ocean,freight,,,,,', 'rate,Atlantis,QAHMD,40HC,per container,2400,,,24,Ocean,freight,,,,,', 'rate,Shanghai,Doha port,40HC,per container,2400,,,24,Ocean 2,freight,,,,,'];
      const p = await previewSheet(tx, sheet('Pre', 'FCL', rows));
      expect(p).toMatchObject({ rows: 3, lines: 1, version: 1, replaces: null });
      expect(p.problems.map((x) => [x.line, x.code])).toEqual([[3, 'origin_unknown'], [4, 'destination_ambiguous']]);
      expect(p.problems[1]!.suggestions!.map((s) => s.code).sort()).toEqual(['QADOH', 'QAHMD']);
      expect(p.problems[0]!.message).toMatch(/Atlantis/);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rate_sheet`)).rows[0].n).toBe(0);
      // the person adds the company's name for the place in Settings and checks again
      await saveCompanyAlias(tx, 'Doha port', 'QAHMD', actor(w));
      const again = await previewSheet(tx, sheet('Pre', 'FCL', rows));
      expect(again.problems.map((x) => x.line)).toEqual([3]);
      expect(again.lines).toBe(2);
      // a file with a problem is not imported unless the person says to leave the bad line out
      await expect(createSheet(tx, actor(w), sheet('Pre', 'FCL', rows))).rejects.toMatchObject({ code: 'refused' });
      const made = await createSheet(tx, actor(w), { ...sheet('Pre', 'FCL', rows), skipProblems: true });
      expect(made).toMatchObject({ status: 'draft', version: 1, lines: 2 });
      expect((await getSheet(tx, made.id)).rateLines.map((l) => [l.lineNo, l.origin.code, l.destination.code])).toEqual([[2, 'CNSGH', 'QAHMD'], [4, 'CNSGH', 'QAHMD']]);
    });
  });
  it('a sheet in RMB is a sheet in CNY (an unambiguous name), a bare "$" a sheet in USD (decision 64); "dollar" and a code that is not a currency are refused as before', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const made = await createSheet(tx, actor(w), sheet('Renminbi', 'FCL', ['rate,CNSGH,QAHMD,40HC,per container,5200,,,,,,,,,,'], { currency: 'rmb' }));
      expect(made.currency).toBe('CNY');
      expect((await createSheet(tx, actor(w), sheet('Dollar sign', 'FCL', ['rate,CNSGH,QAHMD,40HC,per container,5200,,,,,,,,,,'], { currency: '$' }))).currency).toBe('USD');
      for (const bad of ['dollar', 'XYZ']) await expect(createSheet(tx, actor(w), sheet(`Bad ${bad}`, 'FCL', ['rate,CNSGH,QAHMD,40HC,per container,5200,,,,,,,,,,'], { currency: bad })), bad).rejects.toMatchObject({ code: 'invalid' });
    });
  });
  it('air: an airport code reads, a seaport-only place says it has no airport; road: a truck sheet reads city places', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const air = await previewSheet(tx, sheet('Air', 'AIR', ['rate,DEFRA,DOH,,per kg,5,,0,2,Air,,,,,,', 'rate,DEFRA,Shanghai,,per kg,5,,0,2,Air,,,,,,'], {}));
      expect(air.lines).toBe(1);
      expect(air.problems).toHaveLength(1);
      expect(air.problems[0]).toMatchObject({ line: 3, code: 'destination_no_airport' });
      const road = await previewSheet(tx, sheet('Road', 'FTL', ['rate,Istanbul,Doha,Tautliner,per truck,3400,,,3,Road,,,,,,']));
      expect(road).toMatchObject({ lines: 1, problems: [] });
    });
  });
  it('line-level problems: basis that does not fit the mode, a bad number, a size that is not a size, a duplicate, another currency, a border line on a sea sheet, a surcharge on a left-out line', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const p = await previewSheet(tx, sheet('Bad', 'FCL', [
        'rate,CNSGH,QAHMD,40HC,per container,2400,,,,Ocean,,,,,,',        // 2 ok
        'rate,CNSGH,QAHMD,40HC,per container,2500,,,,Ocean,,,,,,',        // 3 duplicate of 2
        'rate,CNSGH,QAHMD,45XX,per container,2400,,,,Ocean,,,,,,',        // 4 size
        'rate,CNSGH,QAHMD,20GP,per kg,2400,,,,Ocean,,,,,,',               // 5 basis
        'rate,CNSGH,QAHMD,20GP,per container,abc,,,,Ocean,,,,,,',         // 6 number
        'rate,CNSGH,QAHMD,20GP,per container,1000,,,,Ocean,,,,,,',        // 7 ok
        'surcharge,,,,per container,10,,,,BAF,,4,,,,',                    // 8 applies to line 4 (left out)
        'border,,,,per truck,250,,,,Salwa,,,,SA,QA,',                     // 9 border on a sea sheet
        'surcharge,,,,per container,10,,,,,,,,,,',                        // 10 no label
        'rate,CNSGH,QAHMD,20GP,per container,1000,,,,Other,,,,,,',        // 11 ok (other label)
      ]));
      expect(p.problems.map((x) => [x.line, x.code])).toEqual([[3, 'duplicate'], [4, 'equipment_bad'], [5, 'basis_bad'], [6, 'amount_bad'], [8, 'applies_left_out'], [9, 'border_mode'], [10, 'label_missing']]);
      expect(p.lines).toBe(3);
    });
  });
  it('Arabic and forgiving English header names read the same file', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const ar = 'المنشأ,الوجهة,الحاوية,الأساس,السعر,البند\nCNSGH,QAHMD,40HC,لكل حاوية,2400,شحن بحري';
      const en = 'From,To,Container Size,Per,Price,Description\nCNSGH,QAHMD,40 HC,per container,"2,400.00",Ocean';
      for (const text of [ar, en]) expect(await previewSheet(tx, { name: 'Hdr', mode: 'FCL', currency: 'USD', csv: text })).toMatchObject({ lines: 1, problems: [] });
      expect((await previewSheet(tx, { name: 'Hdr', mode: 'FCL', currency: 'USD', csv: 'origin,destination\nCNSGH,QAHMD' })).problems[0]).toMatchObject({ code: 'missing_column' });
    });
  });
});

describe('versions and activation', () => {
  it('the same name again is version + 1 and supersedes the old one only on activation; an active sheet is never edited; a drafted sheet can be thrown away', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rows = ['rate,CNSGH,QAHMD,40HC,per container,2400,,,,Ocean,,,,,,'];
      const v1 = await createSheet(tx, actor(w), sheet('Shanghai FCL Q4', 'FCL', rows));
      expect(v1).toMatchObject({ version: 1, status: 'draft' });
      await activateSheet(tx, actor(w), v1.id, { today: '2026-11-12' });
      const v2 = await createSheet(tx, actor(w), sheet('shanghai fcl q4', 'FCL', ['rate,CNSGH,QAHMD,40HC,per container,2300,,,,Ocean,,,,,,']));
      expect(v2).toMatchObject({ version: 2, status: 'draft' });
      expect((await listSheets(tx)).map((s) => [s.version, s.status])).toEqual([[2, 'draft'], [1, 'active']]);
      await activateSheet(tx, actor(w), v2.id, { today: '2026-11-12' });
      expect((await listSheets(tx)).map((s) => [s.version, s.status])).toEqual([[2, 'active'], [1, 'superseded']]);
      await expect(activateSheet(tx, actor(w), v1.id)).rejects.toMatchObject({ code: 'conflict' });
      await expect(discardDraft(tx, actor(w), v2.id)).rejects.toMatchObject({ code: 'conflict' });
      await expect(createSheet(tx, actor(w), sheet('Shanghai FCL Q4', 'LCL', ['rate,CNSGH,QAHMD,,per cbm,40,,,,x,,,,,,']))).rejects.toMatchObject({ code: 'conflict' });
      const v3 = await createSheet(tx, actor(w), sheet('Shanghai FCL Q4', 'FCL', rows));
      await discardDraft(tx, actor(w), v3.id);
      expect((await listSheets(tx)).map((s) => s.version)).toEqual([2, 1]);
      // the line rows of an active sheet cannot be changed: the app role has no UPDATE on them
      await expect(tx.query(`SAVEPOINT s; UPDATE rate_line SET amount = 1`)).rejects.toThrow();
    });
  });
  it('a sheet that has already run out is not activated', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await createSheet(tx, actor(w), sheet('Old', 'FCL', ['rate,CNSGH,QAHMD,40HC,per container,2400,,,,Ocean,,,,,,'], { validFrom: '2025-01-01', validTo: '2025-12-31' }));
      await expect(activateSheet(tx, actor(w), s.id, { today: '2026-11-12' })).rejects.toBeInstanceOf(RatesError);
    });
  });
});

describe('a quote from a sheet, for each of the five modes', () => {
  it('FCL by size: 2 x 40HC at 2,400, BAF per container on line 2, documentation at the origin, THC at the destination: rows carry the label data and the breakdown traces to line numbers', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await activeSheet(tx, w, sheet('Shanghai FCL Q4', 'FCL', [
        'rate,CNSGH,QAHMD,40HC,per container,2400,,,24,Ocean freight,freight,,port to port,,,Example Line',
        'rate,CNSGH,QAHMD,20GP,per container,1500,,,24,Ocean freight,freight,,,,,',
        'surcharge,,,,per container,120,,,,BAF,freight,2,,,,',
        'fee,,,,per shipment,45,,,,Documentation,origin,,,,,',
        'surcharge,,,,per container,300,,,,THC,destination,,,,,',
      ]));
      const rfq = await rfqOf(tx, w, 'FCL');
      const r = await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW });
      expect(r).toMatchObject({ created: 1, unchanged: 0, problem: null, sheets: 1, matched: 1 });
      const [q] = await sheetQuotes(tx, rfq.id);
      expect(q).toMatchObject({ source: 'sheet', status: 'received', partner_id: null, partner_name: 'Your rate sheet: Shanghai FCL Q4', sheet_name: 'Shanghai FCL Q4', sheet_version: 1, sheet_line_no: 2, unit: 'per_container', currency: 'USD', carrier: 'Example Line', routing: null, transit_days: 24, valid_until: '2027-06-30' });
      expect(Number(q!.unit_amount)).toBe(2400);
      expect(Number(q!.total_amount)).toBe(5040);                          // 2 x 2,400 + 2 x 120 (BAF)
      expect(q!.coverage).toMatchObject({ covers_to: null });                // the sheet's own scope text ("port to port"), read the way a partner's is
      const by = (sec: string) => (q!.charges as Array<Record<string, any>>).filter((c) => c.section === sec);
      expect(by('freight').map((c) => [c.sheet.line_no, c.sheet.kind, c.sheet.quantity, c.total, c.part])).toEqual([[2, 'rate', 2, 4800, true], [4, 'surcharge', 2, 240, true]]);
      expect(by('origin').map((c) => [c.label, c.sheet.line_no, c.total])).toEqual([['Documentation', 5, 45]]);
      expect(by('destination').map((c) => [c.label, c.sheet.line_no, c.total])).toEqual([['THC', 6, 600]]);
      expect(await sheetQuotes(tx, rfq.id)).toHaveLength(1);
      expect((await tx.query(`SELECT stage FROM rfq WHERE id = $1`, [rfq.id])).rows[0].stage).toBe('sourcing');
    });
  });
  it('LCL W/M: 7.5 cbm and 9,000 kg is 9 revenue tons x 38 = 342; the minimum 60 does not apply', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await activeSheet(tx, w, sheet('LCL', 'LCL', ['rate,CNSGH,QAHMD,,per cbm,38,60,,30,LCL freight,,,,,,']));
      const rfq = await rfqOf(tx, w, 'LCL', { weightKg: 9000, volumeCbm: 7.5 });
      await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW });
      const [q] = await sheetQuotes(tx, rfq.id);
      expect(q).toMatchObject({ unit: 'per_cbm', sheet_line_no: 2 });
      expect(Number(q!.total_amount)).toBe(342);
    });
  });
  it('AIR with weight breaks: 600 kg and 4.32 cbm is 720 chargeable (divisor 6000); the 500 kg break (line 6) at 3.90 = 2,808.00; minimum on the lane; the break row is the line it traces to', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await activeSheet(tx, w, sheet('Air DEFRA DOH', 'AIR', [
        'rate,DEFRA,QADOH,,per kg,6.80,150,0,2,Air,,,,,,', 'rate,DEFRA,QADOH,,per kg,5.90,,45,2,Air,,,,,,', 'rate,DEFRA,QADOH,,per kg,5.10,,100,2,Air,,,,,,', 'rate,DEFRA,QADOH,,per kg,4.40,,300,2,Air,,,,,,',
        'rate,DEFRA,QADOH,,per kg,3.90,,500,2,Air,,,,,,', 'rate,DEFRA,QADOH,,per kg,3.50,,1000,2,Air,,,,,,',
      ]));
      const rfq = await rfqOf(tx, w, 'AIR', { weightKg: 600, volumeCbm: 4.32 }, { equipment: { pieces: 6 } });
      await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW });
      const qs = await sheetQuotes(tx, rfq.id);
      expect(qs).toHaveLength(1);
      expect(qs[0]).toMatchObject({ unit: 'per_kg', sheet_line_no: 6 });
      expect(Number(qs[0]!.unit_amount)).toBe(3.9);
      expect(Number(qs[0]!.total_amount)).toBe(2808);
      expect((qs[0]!.charges as any[])[0].sheet).toMatchObject({ line_no: 6, quantity: 720, break_from_kg: 500 });
      // a lighter cargo is a different break row, so the earlier quote is set aside and the new one stands
      await tx.query(`UPDATE rfq SET weight_kg = 10, volume_cbm = NULL WHERE id = $1`, [rfq.id]);
      const again = await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW });
      expect(again).toMatchObject({ created: 1, superseded: 1 });
      const now = await sheetQuotes(tx, rfq.id);
      expect(now.filter((q) => q.status === 'received').map((q) => [q.sheet_line_no, Number(q.total_amount)])).toEqual([[2, 150]]);   // 10 x 6.80 = 68 -> the lane's minimum 150
    });
  });
  it('FTL per truck: 2 trucks x 3,400 = 6,800, and a GCC border line only when the lane crosses the border it names; coverage and routing only from the line', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await activeSheet(tx, w, sheet('Road', 'FTL', [
        'rate,AEJEA,QADOH,Tautliner,per truck,3400,,,5,Road freight,,,port to door,,,', 'border,,,,per truck,250,,,,Border crossing,,,,AE,QA,', 'border,,,,per shipment,99,,,,Wrong border,,,,SA,QA,',
      ]));
      const rfq = await rfqOf(tx, w, 'FTL', {}, { originText: 'Jebel Ali', originLocode: 'AEJEA', equipment: { trucks: 2, truckType: 'Tautliner' } });
      await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW });
      const [q] = await sheetQuotes(tx, rfq.id);
      expect(q).toMatchObject({ unit: 'per_truck', routing: null });
      expect(Number(q!.total_amount)).toBe(7300);
      expect((q!.charges as any[]).map((c) => [c.sheet.kind, c.sheet.line_no, c.total])).toEqual([['rate', 2, 6800], ['border', 3, 500]]);
    });
  });
  it('FTL with no truck count: no quote is made, and the line is listed as not priced with the note to ask the customer or enter the count', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await activeSheet(tx, w, sheet('Road no count', 'FTL', ['rate,AEJEA,QADOH,Tautliner,per truck,3400,,,5,Road freight,,,port to door,,,']));
      const rfq = await rfqOf(tx, w, 'FTL', {}, { originText: 'Jebel Ali', originLocode: 'AEJEA', equipment: { truckType: 'Tautliner' } });
      const res = await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW });
      expect(await sheetQuotes(tx, rfq.id)).toEqual([]);
      expect(res.notPriced).toMatchObject([{ code: 'no_trucks', why: expect.stringMatching(/The RFQ has no truck count: ask the customer or enter it\.$/) }]);
    });
  });
  it('LTL per pallet: 4 pallets x 135 = 540 with a 120 border-crossing line (AE to QA), minimum 500 not needed', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await activeSheet(tx, w, sheet('LTL', 'LTL', ['rate,AEJEA,QADOH,,per pallet,135,500,,4,Part load,,,,,,', 'border,,,,per shipment,120,,,,GCC border,,,,AE,QA,']));
      const rfq = await rfqOf(tx, w, 'LTL');
      await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW });
      const [q] = await sheetQuotes(tx, rfq.id);
      expect(q).toMatchObject({ unit: 'per_pallet' });
      expect(Number(q!.total_amount)).toBe(660);
    });
  });
});

describe('idempotent, and never a guess', () => {
  it('running again changes nothing that is the same; a newer sheet version sets the old quote aside; nothing matches when the equipment, validity, place or mode differs', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rows = ['rate,CNSGH,QAHMD,40HC,per container,2400,,,24,Ocean,,,,,,'];
      await activeSheet(tx, w, sheet('Shanghai S', 'FCL', rows));
      const rfq = await rfqOf(tx, w, 'FCL');
      expect(await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW })).toMatchObject({ created: 1 });
      const second = await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW });
      expect(second).toMatchObject({ created: 0, unchanged: 1, superseded: 0 });
      expect(await sheetQuotes(tx, rfq.id)).toHaveLength(1);
      // version 2 (a different rate): the version 1 quote is superseded, never left to compete
      await activeSheet(tx, w, sheet('Shanghai S', 'FCL', ['rate,CNSGH,QAHMD,40HC,per container,2300,,,24,Ocean,,,,,,']));
      expect(await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW })).toMatchObject({ created: 1, superseded: 1 });
      const all = await sheetQuotes(tx, rfq.id);
      expect(all.map((q) => [q.sheet_version, q.status])).toEqual(expect.arrayContaining([[2, 'received'], [1, 'superseded']]));
      expect(all.filter((q) => q.status === 'received')).toHaveLength(1);
      // a 20GP RFQ, an RFQ with no container type, another lane and another mode match nothing
      for (const lane of [{ equipment: { containerType: '20GP', count: 1 } }, { equipment: { count: 1 } }, { destText: 'Doha', destLocode: 'QADOH' }]) {
        const o = await rfqOf(tx, w, 'FCL', {}, lane);
        expect(await sheetQuotesFor(tx, o.id, { actor: actor(w), now: NOW })).toMatchObject({ created: 0, matched: 0 });
      }
      const lcl = await rfqOf(tx, w, 'LCL');
      expect(await sheetQuotesFor(tx, lcl.id, { actor: actor(w), now: NOW })).toMatchObject({ created: 0, sheets: 0 });
    });
  });
  it('validity: a sheet that does not cover today or the ready date is not used and is named; a quantity the RFQ does not give means no quote and the reason', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rows = ['rate,CNSGH,QAHMD,40HC,per container,2400,,,24,Ocean,,,,,,'];
      await activeSheet(tx, w, sheet('Soon', 'FCL', rows, { validFrom: '2026-12-01', validTo: '2027-02-28' }));
      const rfq = await rfqOf(tx, w, 'FCL');
      expect(await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW })).toMatchObject({ created: 0, outOfDate: [{ sheetName: 'Soon', sheetVersion: 1 }] });   // today is 2026-11-12
      await activeSheet(tx, w, sheet('Ends', 'FCL', rows, { validFrom: '2026-01-01', validTo: '2026-12-10' }));
      expect((await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW })).outOfDate.map((x) => x.sheetName).sort()).toEqual(['Ends', 'Soon']);   // ready 2026-12-20 is after it ends
      const noCount = await rfqOf(tx, w, 'FCL', { readyDate: '2026-12-05' }, { equipment: { containerType: '40HC' } });
      const nc = await sheetQuotesFor(tx, noCount.id, { actor: actor(w), now: NOW });
      expect(nc).toMatchObject({ created: 0, matched: 1 });
      expect(nc.notPriced).toEqual([expect.objectContaining({ sheetName: 'Ends', lineNo: 2, code: 'no_containers' })]);
    });
  });
  it('a place that is not confirmed gives no quote and says why', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqOf(tx, w, 'FCL', {}, { originLocode: null, originText: 'Somewhere' });
      expect(await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW })).toMatchObject({ problem: 'places_not_confirmed', created: 0 });
    });
  });
});

describe('the comparison treats a sheet quote like any quote', () => {
  it('complete when the sheet carries what the Incoterm needs (freight and destination for FOB buyer), incomplete with the existing reason otherwise; named "Your rate sheet: ..."', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await activeSheet(tx, w, sheet('Full', 'FCL', ['rate,CNSGH,QAHMD,40HC,per container,2400,,,24,Ocean,,,,,,', 'surcharge,,,,per container,300,,,,THC,destination,,,,,']));
      await activeSheet(tx, w, sheet('Freight only', 'FCL', ['rate,CNSGH,QAHMD,40HC,per container,2000,,,24,Ocean,,,,,,']));
      const rfq = await rfqOf(tx, w, 'FCL');
      await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW });
      const res = await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect(res.options).toBe(2);
      const opts = (await tx.query(`SELECT partner_names, complete, price, incomplete_reasons FROM quote_option WHERE rfq_id = $1 AND status = 'current' ORDER BY partner_names`, [rfq.id])).rows;
      const full = opts.find((o) => o.partner_names[0] === 'Your rate sheet: Full')!, fo = opts.find((o) => o.partner_names[0] === 'Your rate sheet: Freight only')!;
      expect(full).toMatchObject({ complete: true });
      expect(Number(full.price)).toBe(5400);                       // 2 x 2,400 + 2 x 300
      expect(fo.complete).toBe(false);
      // round 5.0 (DESTINATION-CHARGES.md): the freight-only sheet says nothing about destination charges, so they are ASKED of the person (dest_charges_ask), never assumed; still incomplete
      expect((fo.incomplete_reasons as any[]).map((r) => [r.code, r.component])).toEqual([['dest_charges_ask', 'destination']]);
    });
  });
});

describe('another company', () => {
  it('sees none of it: sheets, lines and quotes belong to one company', async () => {
    const a = await world(worlds, 'Company A'), b = await world(worlds, 'Company B');
    const s = await as(a, (tx) => activeSheet(tx, a, sheet('Private', 'FCL', ['rate,CNSGH,QAHMD,40HC,per container,2400,,,24,Ocean,,,,,,'])));
    await as(b, async (tx) => {
      expect(await listSheets(tx)).toEqual([]);
      await expect(getSheet(tx, s.id)).rejects.toMatchObject({ code: 'not_found' });
      await expect(activateSheet(tx, actor(b), s.id)).rejects.toMatchObject({ code: 'not_found' });
      const rfq = await rfqOf(tx, b, 'FCL');
      expect(await sheetQuotesFor(tx, rfq.id, { actor: actor(b), now: NOW })).toMatchObject({ created: 0, sheets: 0 });
      expect((await loadPortResolver(tx)).resolve('Shanghai').status).toBe('known');
    });
  });
});

describe('sheet quotes are priced per lane', () => {
  it('a two-lane RFQ: lane 1 matches a sheet line and is priced with lane_ids [lane 1]; lane 2 matches no sheet and is reported as not priced; running again changes nothing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await activeSheet(tx, w, sheet('Shanghai to Jebel Ali FCL', 'FCL', ['rate,CNSGH,AEJEA,40HC,per container,1900,,,22,Ocean freight,freight,,,,,Example Line']));
      const rfq = await rfqOf(tx, w, 'FCL', {}, { destText: 'Jebel Ali', destLocode: 'AEJEA' });
      const l2 = { laneId: (await tx.query(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_locode, origin_text, dest_locode, dest_text, equipment) VALUES (app_current_tenant(), $1, 2, 'FTL', 'AEJEA', 'Jebel Ali', 'QADOH', 'Doha', '{"trucks":1}') RETURNING id`, [rfq.id])).rows[0].id as string };
      const lane1 = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1 AND seq = 1`, [rfq.id])).rows[0].id as string;
      const r = await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW });
      expect(r.byLane).toHaveLength(2);
      expect(r.byLane[0]).toMatchObject({ laneId: lane1, seq: 1, priced: true, reason: 'priced', created: 1 });
      expect(r.byLane[1]).toMatchObject({ laneId: l2.laneId, seq: 2, priced: false, reason: 'no_sheet', quotes: [] });
      expect(r.created).toBe(1);
      const q = await sheetQuotes(tx, rfq.id);
      expect(q).toHaveLength(1);
      expect(q[0]).toMatchObject({ lane_id: lane1, lane_ids: [lane1], needs_lane: false, partner_id: null });
      expect(Number(q[0]!.total_amount)).toBe(3800);
      const again = await sheetQuotesFor(tx, rfq.id, { actor: actor(w), now: NOW });
      expect(again).toMatchObject({ created: 0, unchanged: 1 });
      expect(again.byLane[1]!.priced).toBe(false);
    });
  });
});
