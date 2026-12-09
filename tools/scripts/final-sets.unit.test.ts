// Round 5.4: the loaders of the two final blind sets parse the files as they are, the shape mappings, the scoring's two hard rules, and the run-once record. No model, no network; the set files are only read.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { keyOfRead } from '../../fixtures/partner-cases/run.ts';
import type { PartnerReplyRead } from '../../packages/sourcing/src/contracts.ts';
import { appendRun, cargoExpected, finalRequestText, loadPartnerFinal, loadSorterFinal, parseCoverage, parsePartner, parseSorter, refuseSecondLive, refuseSecondScore, RIGHT_FINAL, runNumbers, scoreFinal, statesCargo } from './lib/final-sets.ts';

describe('the loaders read both final sets as they are', () => {
  it('sorter: 40 mails, four classes, each at least 4, 15 RFQ', () => {
    const s = loadSorterFinal();
    expect(s).toHaveLength(40);
    const n = (c: string) => s.filter((f) => f.expected === c).length;
    expect([n('RFQ'), n('POSSIBLE_RFQ'), n('PARTNER_REPLY'), n('ORDINARY')].every((x) => x >= 4)).toBe(true);
    expect(s.filter((f) => f.expected === 'RFQ' && statesCargo(f)).length).toBeGreaterThanOrEqual(10);
  });
  it('partner: 30 replies pb-b01..pb-b30, five modes, three coverage classes, origin and destination on every lane', () => {
    const p = loadPartnerFinal();
    expect(p.map((c) => c.id)).toEqual(Array.from({ length: 30 }, (_, i) => `pb-b${String(i + 1).padStart(2, '0')}`));
    expect(new Set(p.map((c) => c.lane.mode))).toEqual(new Set(['AIR', 'FCL', 'LCL', 'FTL', 'LTL']));
    expect(p.filter((c) => c.coverageTruth.cls === 'stops').length).toBeGreaterThanOrEqual(6);
    expect(p.filter((c) => c.coverageTruth.cls === 'not stated').length).toBeGreaterThanOrEqual(4);
    expect(p.every((c) => (c.lane.equipment as Record<string, unknown>).origin && (c.lane.equipment as Record<string, unknown>).destination)).toBe(true);
  });
  it('the request text is the product\'s: the date line and the lane in the product\'s words', () => {
    const p = loadPartnerFinal();
    expect(finalRequestText(p[0]!)).toContain('Mail date: 2026-12-09. We asked for: FCL 40HC x2.');
    expect(finalRequestText(p.find((c) => c.lane.mode === 'FTL')!)).toMatch(/We asked for: FTL \d truck\(s\)\./);
    expect(finalRequestText(p.find((c) => c.lane.mode === 'AIR')!)).toMatch(/We asked for: AIR \d+ kg \d+ kg chargeable\./);
  });
  it('refuses a malformed set', () => {
    expect(() => parseSorter([{ id: 'x', expected: 'MAYBE' }])).toThrow(/class/);
    expect(() => parsePartner([{ id: 'a', lane: { mode: 'air', equipment: {} } }])).toThrow(/mode/);
    expect(() => parseCoverage('covers all')).toThrow(/coverage/);
  });
});

describe('the shape mappings', () => {
  it('coverage: three plain strings', () => {
    expect(parseCoverage('reaches the destination')).toEqual({ cls: 'reaches', place: null });
    expect(parseCoverage('not stated')).toEqual({ cls: 'not stated', place: null });
    expect(parseCoverage('stops short at Habur border')).toEqual({ cls: 'stops', place: 'Habur border' });
  });
  it('a stop-short truth becomes the scorer\'s stopShort truth with the stop place; the set\'s file is untouched', () => {
    const c = loadPartnerFinal().find((x) => x.id === 'pb-b21')!;
    expect(c.truth.stopShort).toBe(true);
    expect(c.truth.coverage).toEqual({ from: null, to: null, covers_to: 'Habur border' });
    expect(fs.readFileSync(path.resolve(import.meta.dirname, '../../fixtures/partner-final/partner-final-30.json'), 'utf8')).toContain('"stops short at Habur border"');
  });
  it('cargo truth: the set\'s null is "not stated"; Fahrenheit and Celsius compare in degrees C', () => {
    const m = loadSorterFinal().find((f) => f.id === 'm40')!;
    expect((cargoExpected(m) as Record<string, any>).temperature.unit).toBe('F');
    expect(RIGHT_FINAL.temperature!({ value: { min: 1.7, max: 4.4, mode: 'range' }, unit: 'C' }, { min: 35, max: 40, unit: 'F', mode: 'range' })).toBe(true);
    expect(RIGHT_FINAL.temperature!({ value: { min: 35, max: 40, mode: 'range' }, unit: 'F' }, { min: 35, max: 40, unit: 'F', mode: 'range' })).toBe(true);
    expect(RIGHT_FINAL.temperature!({ value: { min: 2, max: 8, mode: 'range' }, unit: 'C' }, { min: 35, max: 40, unit: 'F', mode: 'range' })).toBe(false);
    expect(RIGHT_FINAL.piece_weight!({ value: 450, unit: 'lb' }, { value: 450, unit: 'lb' })).toBe(true);
  });
});

describe('the two hard rules are set by the scoring', () => {
  const base = loadPartnerFinal().find((c) => c.id === 'pb-b21')!;   // FTL, 1 truck, stops short at the Habur border
  const truth = base.truth;
  const quote = (over: Record<string, unknown>, cov: unknown): PartnerReplyRead => ({
    kind: 'quote', currency: truth.currency, unit_amount: truth.unit_amount, unit: truth.unit, routing: null, via_port: null, coverage: cov, transit_days: null, valid_until: null, warnings: [], charges: [], charge_notes: [], notes: null, ...over,
  } as unknown as PartnerReplyRead);
  const score = (r: PartnerReplyRead) => scoreFinal(base, r, keyOfRead(r, base), [], 'text');
  it('a stop-short reply read as reaching the destination is flagged', () => {
    const r = score(quote({}, { from: 'door', to: 'door', covers_to: base.lane.equipment.destination, text: 'delivered' }));
    expect(r.reaching).toBe(true);
  });
  it('limited at the partner\'s own words is not reaching; "not stated" is listed apart', () => {
    expect(score(quote({}, { from: null, to: null, covers_to: 'Habur border', text: 'up to Habur border only', limited: true })).reaching).toBe(false);
    const ns = score(quote({}, null));
    expect(ns.reaching).toBe(false);
    expect(ns.notStated).toBe(true);
  });
  it('a wrong unit amount is money wrong; the right one is not', () => {
    expect(score(quote({ unit_amount: (truth.unit_amount as number) + 1 }, null)).moneyWrong).toContain('unit_amount');
    expect(score(quote({}, null)).moneyWrong).toEqual([]);
  });
});

describe('the run-once record', () => {
  let file: string;
  beforeEach(() => { file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'runs-')), 'blind-runs-final.json'); process.env.BLIND_RUNS_FILE = file; delete process.env.ALLOW_RERUN; });
  afterEach(() => { delete process.env.BLIND_RUNS_FILE; delete process.env.ALLOW_RERUN; });
  it('a first live run is allowed; after it (or with every recording present) a second is refused unless ALLOW_RERUN=1', () => {
    expect(runNumbers('partner')).toEqual({ live: 0, scored: 0 });
    expect(refuseSecondLive('partner', false)).toBeNull();
    expect(refuseSecondLive('partner', true)).toMatch(/ONCE/);
    expect(appendRun('partner', { kind: 'live', calls: 30, usd: 0.2 })).toBe(1);
    expect(runNumbers('partner')).toEqual({ live: 1, scored: 0 });
    expect(refuseSecondLive('partner', false)).toMatch(/already recorded live 1/);
    expect(refuseSecondLive('sorter', false)).toBeNull();   // the two sets are counted apart
    process.env.ALLOW_RERUN = '1';
    expect(refuseSecondLive('partner', true)).toBeNull();
  });
  it('a second scoring is refused unless ALLOW_RERUN=1', () => {
    expect(refuseSecondScore('sorter')).toBeNull();
    appendRun('sorter', { kind: 'scored' });
    expect(refuseSecondScore('sorter')).toMatch(/already scored 1/);
    process.env.ALLOW_RERUN = '1';
    expect(refuseSecondScore('sorter')).toBeNull();
  });
});
