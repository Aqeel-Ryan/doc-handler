import { describe, expect, it } from 'vitest';
import type { PortResolver } from '@spot/kernel';
import { readTwoLegs } from '../src/read/two-legs.ts';
import type { ReadPlace } from '../src/read/types.ts';

const CODES: Record<string, string> = { hamburg: 'DEHAM', 'jebel ali': 'AEJEA', doha: 'QADOH', riyadh: 'SARUH', hamad: 'QAHMD', shanghai: 'CNSHA' };
const resolver = {
  resolve: (s: string) => { const code = CODES[s.trim().toLowerCase()]; return code ? { status: 'known', code, name: s } : { status: 'uncertain', reason: 'unknown', suggestions: [] }; },
  countryOf: () => null,
} as unknown as PortResolver;
const place = (name: string) => ({ status: 'known', code: CODES[name.toLowerCase()]!, name, text: name }) as unknown as ReadPlace;
const read = (text: string, o: { mode?: 'FCL' | 'LCL' | 'AIR'; dest?: string; equipment?: Record<string, unknown>; weightKg?: number; volumeCbm?: number; reefer?: boolean } = {}) =>
  readTwoLegs(text, { resolver, mode: o.mode ?? 'FCL', origin: place('Hamburg'), destination: place(o.dest ?? 'Doha'), equipment: o.equipment ?? { container_type: '40OT', count: 1 }, weightKg: o.weightKg, volumeCbm: o.volumeCbm, reefer: o.reefer });
const ends = (t: ReturnType<typeof read>) => [t.hub?.status === 'known' ? t.hub.code : null, t.second?.destination.status === 'known' ? t.second.destination.code : null, t.second?.mode ?? null];

describe('two legs stated plainly (decision 7)', () => {
  it('sea to a port and then truck: both lanes, lane 1 ending at the port, one truck for a 40-foot box', () => {
    const t = read('The plan is to go by sea to Jebel Ali and then truck it across the border to our yard in Doha, as there is no suitable vessel to Hamad until February. Can you give us sea and road separately if easier?');
    expect(ends(t)).toEqual(['AEJEA', 'QADOH', 'FTL']);
    expect(t.second!.equipment).toEqual({ trucks: 1 });
  });
  it('the road leg names its own place, or takes the destination of the whole movement', () => {
    expect(ends(read('2 x 40HC Shanghai to Jebel Ali by sea, then trucking to Riyadh.', { dest: 'Jebel Ali' }))).toEqual(['AEJEA', 'SARUH', 'FTL']);
    expect(ends(read('By sea to Jebel Ali then truck to our warehouse.'))).toEqual(['AEJEA', 'QADOH', 'FTL']);
  });
  it('cargo that is not a full container goes by its words, its nature, then its size', () => {
    const air = (o: Parameters<typeof read>[1], extra = '') => read(`By air to Jebel Ali and then truck to Doha.${extra}`, { mode: 'AIR', equipment: {}, ...o }).second;
    expect(air({ weightKg: 450, volumeCbm: 3 })).toMatchObject({ mode: 'LTL', equipment: { kg: 450, cbm: 3 } });
    expect(air({ weightKg: 30_000 })).toMatchObject({ mode: 'FTL', equipment: { trucks: 2 } });
    expect(air({ weightKg: 450, reefer: true })).toMatchObject({ mode: 'FTL', equipment: { trucks: 1, truck_type: 'reefer' } });
    expect(air({ weightKg: 450 }, ' We need a full truck.')).toMatchObject({ mode: 'FTL' });
    expect(air({ weightKg: 450 }, ' We do not need a full truck.')).toMatchObject({ mode: 'LTL' });
    expect(air({})).toBeNull();
  });
  it('20-foot boxes: a truck each, or two to a truck when the weight is known and allows it', () => {
    const boxes = (weightKg?: number) => read('By sea to Jebel Ali and then truck to Doha.', { equipment: { container_type: '20GP', count: 2 }, weightKg }).second!.equipment;
    expect([boxes(), boxes(16_000), boxes(40_000)]).toEqual([{ trucks: 2 }, { trucks: 1 }, { trucks: 2 }]);
  });
  it('the ways customers join the two legs', () => {
    for (const s of ['Sea freight to Jebel Ali + trucking to Riyadh.', 'By sea to Jebel Ali, onward by road to Riyadh.', 'By sea to Jebel Ali followed by road transport to Riyadh.', 'By sea to Jebel Ali. From there, truck it to Riyadh.',
      'By sea to Jebel Ali then overland to Riyadh.', 'To Jebel Ali by sea, where it will be trucked to Riyadh.', 'Ship to Jebel Ali and truck to Riyadh from there.', 'As there is no direct vessel, by sea to Jebel Ali and then truck to Riyadh.'])
      expect(ends(read(s, { dest: 'Riyadh' })), s).toEqual(['AEJEA', 'SARUH', 'FTL']);
  });
  it('another way offered, or a road leg that comes first, is not two plain legs', () => {
    expect(read('By sea to Jebel Ali then truck to Riyadh. Alternatively, sea direct to Hamad.')).toMatchObject({ second: null, seen: expect.any(String) });
    expect(read('Truck from Riyadh to Doha and then by sea to Hamad.').second).toBeNull();
  });
  it('not sure: no second lane', () => {
    for (const s of ['By sea to Jebel Ali or truck to Doha.', 'By sea to Jebel Ali and then maybe truck to Doha.', 'We do not want sea to Jebel Ali and then truck to Doha.', 'Door delivery in Doha please.', 'By sea to Jebel Ali and then deliver to Doha.'])
      expect(read(s).second, s).toBeNull();
    expect(read('By sea to Jebel Ali and then truck to Doha.', { mode: 'AIR' }).second).toBeNull();
  });
  it('a plain sea leg with an unclear road end still ends lane 1 at its port', () => {
    expect(ends(read('By sea to Jebel Ali and then truck to our site.', { dest: 'Jebel Ali' }))).toEqual(['AEJEA', null, null]);
  });
  it('trucking to collect the cargo, or a note about the truck, is not a second leg and asks nothing', () => {
    for (const s of ['By sea to Hamad, and trucking from our factory in Riyadh to the port.', 'By sea to Hamad and truck collection in Riyadh.', 'By sea to Hamad, then we need pre-carriage by truck in Shanghai.',
      'By sea to Hamad, and truck loading must be side-loading.'])
      expect(read(s, { dest: 'Hamad' }), s).toMatchObject({ second: null, hub: null, notOnward: true });
  });
  it('three legs are laid out by a person', () => {
    expect(read('By sea to Jebel Ali then truck to Riyadh then truck to Doha.')).toMatchObject({ second: null, seen: expect.any(String) });
  });
  it('a road leg the customer arranges himself is not ours to quote: no lane, no question', () => {
    for (const s of ['1x40HC by sea to Jebel Ali, and our own trucks will take it to Riyadh.', 'By sea to Jebel Ali, then we will arrange trucking to Riyadh ourselves.', 'By sea to Jebel Ali, then the consignee will arrange the truck to Riyadh.'])
      expect(read(s), s).toMatchObject({ second: null, hub: null, notOnward: true });
  });
  it('another way offered in another sentence is not two plain legs', () => {
    for (const s of ['By sea to Jebel Ali then truck to Riyadh. If rates are high we may look at air instead.', 'By sea to Jebel Ali then truck to Riyadh. Also please quote direct by truck to Riyadh.'])
      expect(read(s, { dest: 'Riyadh' }).second, s).toBeNull();
  });
  it('the road end is known but not the load: lane 1 keeps the journey\'s end and a person is asked', () => {
    expect(readTwoLegs('By air to Jebel Ali then truck to Doha.', { resolver, mode: 'AIR', origin: place('Hamburg'), destination: place('Doha'), equipment: {} })).toMatchObject({ hub: null, second: null, seen: expect.any(String) });
  });
});
