import { describe, expect, it } from 'vitest';
import { coverageSaid, routingSaid, totalFor } from '../src/quote/index.ts';

const none = { weightKg: null, volumeCbm: null };

describe('totalFor: the total for THIS shipment from a unit price; null when the lane or cargo lacks what the unit needs', () => {
  it('per_container x the container count (FCL only)', () => {
    expect(totalFor('per_container', 2150, { mode: 'FCL', equipment: { container_type: '40HC', count: 2 } }, none)).toBe(4300);
    expect(totalFor('per_container', 2150, { mode: 'FCL', equipment: { container_type: '40HC' } }, none)).toBeNull();
    expect(totalFor('per_container', 2150, { mode: 'LCL', equipment: { count: 2 } }, none)).toBeNull();
  });
  it('the partner\'s RAW words for W/M make a per-cbm price W/M on any mode: "per W/M", "USD/RT", "per revenue tonne" (round 3.3 re-review: never priced on the volume alone)', () => {
    const cargo = { weightKg: 9000, volumeCbm: 4 };   // 9 t > 4 cbm: W/M is 9 revenue tons
    for (const said of ['per W/M', 'W/M basis', 'USD/RT', 'per revenue tonne', 'frt ton']) {
      expect(totalFor('per_cbm', 50, { mode: 'FCL', equipment: { container_type: '20GP', count: 1 } }, cargo, said), said).toBe(450);
      expect(totalFor('per_cbm', 50, { mode: 'AIR', equipment: {} }, { weightKg: null, volumeCbm: 4 }, said), `${said}: W/M needs the weight too`).toBeNull();
    }
    expect(totalFor('per_cbm', 50, { mode: 'FCL', equipment: { container_type: '20GP', count: 1 } }, cargo, 'per cbm')).toBe(200);   // no W/M words off LCL: the volume
    expect(totalFor('per_cbm', 50, { mode: 'FCL', equipment: { container_type: '20GP', count: 1 } }, cargo, 'port to port')).toBe(200);   // "port" is not "RT"
  });
  it('per_cbm x the greater of the volume, the weight in tonnes and 1 (LCL, with both known)', () => {
    const lcl = { mode: 'LCL' as const, equipment: {} };
    expect(totalFor('per_cbm', 55, lcl, { weightKg: 3200, volumeCbm: 7.5 })).toBe(412.5);
    expect(totalFor('per_cbm', 50, lcl, { weightKg: 5000, volumeCbm: 2 })).toBe(250);
    expect(totalFor('per_cbm', 50, lcl, { weightKg: 200, volumeCbm: 0.4 })).toBe(50);
    expect(totalFor('per_cbm', 50, { mode: 'LCL', equipment: { cbm: 3, kg: 1000 } }, none)).toBe(150); // the lane's own facts when the cargo has none
    expect(totalFor('per_cbm', 50, lcl, { weightKg: null, volumeCbm: 3 })).toBeNull();
    // owner 2026-12-08: W/M needs both; the weight alone is not enough either (the missing volume is never 0)
    expect(totalFor('per_cbm', 50, lcl, { weightKg: 4000, volumeCbm: null })).toBeNull();
    expect(totalFor('per_cbm', 50, { mode: 'LCL', equipment: { kg: 4000 } }, none)).toBeNull();
  });
  it('per_cbm off LCL: charged on the volume (the ONE W/M rule, @spot/kernel isWm, as the charge reader, the tariff and the rate sheets); W/M in the partner\'s words: W/M on any mode', () => {
    expect(totalFor('per_cbm', 50, { mode: 'FCL', equipment: {} }, { weightKg: 3200, volumeCbm: 7.5 })).toBe(375);
    expect(totalFor('per_cbm', 50, { mode: 'AIR', equipment: { cbm: 2 } }, none)).toBe(100);
    expect(totalFor('per_cbm', 50, { mode: 'FCL', equipment: {} }, { weightKg: 3200, volumeCbm: null })).toBeNull();   // the volume is needed, never guessed
    expect(totalFor('per_cbm', 50, { mode: 'FCL', equipment: {} }, { weightKg: 9000, volumeCbm: 7.5 }, 'W/M')).toBe(450);   // the partner wrote W/M: the greater of 7.5 cbm and 9 t
    expect(totalFor('per_cbm', 50, { mode: 'FCL', equipment: {} }, { weightKg: null, volumeCbm: 7.5 }, 'W/M')).toBeNull();   // W/M needs both
  });
  it('per_kg x the chargeable kg (AIR: equipment.chargeable_kg, else the weight)', () => {
    expect(totalFor('per_kg', 3.2, { mode: 'AIR', equipment: { chargeable_kg: 300 } }, { weightKg: 250, volumeCbm: null })).toBe(960);
    expect(totalFor('per_kg', 3.2, { mode: 'AIR', equipment: {} }, { weightKg: 250, volumeCbm: null })).toBe(800);
    expect(totalFor('per_kg', 3.2, { mode: 'AIR', equipment: {} }, none)).toBeNull();
    expect(totalFor('per_kg', 3.2, { mode: 'FCL', equipment: { count: 1 } }, { weightKg: 18000, volumeCbm: null })).toBeNull();
  });
  it('per_truck x the trucks (FTL)', () => {
    expect(totalFor('per_truck', 1200, { mode: 'FTL', equipment: { trucks: 2 } }, none)).toBe(2400);
    expect(totalFor('per_truck', 1200, { mode: 'FTL', equipment: {} }, none)).toBeNull();
    expect(totalFor('per_truck', 1200, { mode: 'FCL', equipment: { trucks: 2 } }, none)).toBeNull();
  });
  it('per_pallet x the pallets (LTL)', () => {
    expect(totalFor('per_pallet', 180, { mode: 'LTL', equipment: { pallets: 6 } }, none)).toBe(1080);
    expect(totalFor('per_pallet', 180, { mode: 'LTL', equipment: {} }, none)).toBeNull();
  });
  it('lump_sum is the amount, whatever the lane holds; amounts are rounded to the cent', () => {
    expect(totalFor('lump_sum', 3700, { mode: 'FCL', equipment: {} }, none)).toBe(3700);
    expect(totalFor('per_kg', 3.333, { mode: 'AIR', equipment: { chargeable_kg: 100 } }, none)).toBe(333.3);
  });
});

describe('coverageSaid: the partner’s own words, never inferred', () => {
  const c = (t: string) => coverageSaid(t);
  it('the port, airport and door pairs', () => {
    expect(c('Rate is door to door')).toEqual({ from: 'door', to: 'door', covers_to: null, text: 'door to door' });
    expect(c('Door-to-Door service')).toMatchObject({ from: 'door', to: 'door' });
    expect(c('CY/CY basis')).toMatchObject({ from: 'port', to: 'port' });
    expect(c('LCL CFS/CFS')).toMatchObject({ from: 'port', to: 'port' });
    expect(c('Port to port only')).toMatchObject({ from: 'port', to: 'port' });
    expect(c('airport to airport')).toMatchObject({ from: 'airport', to: 'airport' });
  });
  it('delivered / DAP / to door / ex works pickup / until / up to', () => {
    expect(c('Rate DAP Riyadh')).toMatchObject({ from: null, to: 'door', covers_to: 'Riyadh' });
    expect(c('DAP Jebel Ali Port')).toMatchObject({ to: 'port', covers_to: 'Jebel Ali Port' });
    expect(c('Delivered to Dammam Warehouse')).toMatchObject({ to: 'door', covers_to: 'Dammam Warehouse' });
    expect(c('Delivered to Doha by sea')).toMatchObject({ to: 'door', covers_to: 'Doha' });
    expect(c('Price includes delivery to door')).toMatchObject({ to: 'door' });
    expect(c('Includes ex works pickup from supplier')).toMatchObject({ from: 'door', to: null });
    expect(c('Our rate runs until Jebel Ali')).toMatchObject({ covers_to: 'Jebel Ali', to: null });
    expect(c('Rate is up to Hamad Port')).toMatchObject({ covers_to: 'Hamad Port', to: 'port' });
  });
  it('"rate valid to <port> only" and "excluding inland / trucking / delivery to <place>" stop at the port', () => {
    expect(c('Rate valid to Jebel Ali only')).toMatchObject({ to: 'port', covers_to: 'Jebel Ali' });
    expect(c('Excluding inland haulage to Riyadh')).toMatchObject({ to: 'port', covers_to: 'Riyadh' });
    expect(c('excluding trucking')).toMatchObject({ to: 'port', covers_to: null });
    expect(c('Excl. delivery to Doha')).toMatchObject({ to: 'port', covers_to: 'Doha' });
  });
  it('Arabic', () => {
    expect(c('السعر من الباب إلى الباب')).toMatchObject({ from: 'door', to: 'door' });
    expect(c('من ميناء إلى ميناء')).toMatchObject({ from: 'port', to: 'port' });
    expect(c('السعر شامل التوصيل')).toMatchObject({ from: null, to: 'door' });
  });
  it('null when nothing is said; dates and durations after "until" / "up to" are not places', () => {
    expect(c('Rate USD 2000 per 40HC. Valid until 30 Nov. Up to 5 days free.')).toBeNull();
    expect(c('valid until further notice')).toBeNull();
    expect(c('Valid until November')).toBeNull();
    expect(c('')).toBeNull();
  });
});

describe('routingSaid', () => {
  it('only what is stated', () => {
    expect(routingSaid('Service: via Jebel Ali weekly')).toEqual({ routing: 'via_hub', via_port: 'Jebel Ali' });
    expect(routingSaid('T/S at Salalah')).toEqual({ routing: 'via_hub', via_port: 'Salalah' });
    expect(routingSaid('transshipment Singapore')).toEqual({ routing: 'via_hub', via_port: 'Singapore' });
    expect(routingSaid('direct sailing')).toEqual({ routing: 'direct', via_port: null });
    expect(routingSaid('خدمة مباشرة')).toEqual({ routing: 'direct', via_port: null });
    expect(routingSaid('Weekly sailing, 24 days')).toBeNull();
  });
});
