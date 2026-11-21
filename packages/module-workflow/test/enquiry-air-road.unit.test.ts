import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { heuristicEnquiry, looksAirOrRoad, looksLikeEnquiry, parseCsv, PortIndex, readPieces, routeText, type MailText } from '../src/index.ts';

const csv = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../kernel/src/reference-data/unlocode.csv'), 'utf8');
const ports = new PortIndex(parseCsv(csv).slice(1).map(([code, country, , name]) => ({ code: code!, country: country!, name: name! })));
const ctx = { reader: null, ports, tenantCountry: 'QA', today: new Date('2026-11-12T00:00:00Z') };
const mail = (subject: string, body: string): MailText => ({ messageId: '<a@x>', from: 'buyer@argus.example', fromName: 'Buyer', to: ['sales@gulf.example'], cc: [], subject, body, date: new Date('2026-11-12T08:00:00Z'), inReplyTo: [], references: [], attachmentNames: [] } as unknown as MailText);

describe('pieces: per-piece dimensions', () => {
  it('reads a quantity, three sizes in cm and a weight each', () => {
    expect(readPieces('3 pallets 120x80x100 cm, 150 kg each')).toEqual([{ qty: 3, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: 150 }]);
  });
  it('reads several sizes, converts metres and millimetres, and takes a quantity of 1 when none is said', () => {
    expect(readPieces('2 x 60 x 50 x 40 cm and 1.2 x 0.8 x 1 m and 500x400x300 mm')).toEqual([
      { qty: 2, length_cm: 60, width_cm: 50, height_cm: 40, weight_kg: null }, { qty: 1, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: null }, { qty: 1, length_cm: 50, width_cm: 40, height_cm: 30, weight_kg: null }]);
  });
  it('reads Arabic words and Arabic-Indic digits', () => {
    expect(readPieces('٣ منصات بأبعاد ١٢٠×٨٠×١٠٠ سم، ١٥٠ كجم لكل')).toEqual([{ qty: 3, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: 150 }]);
  });
  it('a weight without "each" is not a piece weight (it is the total), and a size with no unit and a huge side is not a piece', () => {
    expect(readPieces('2 boxes 40x30x20 cm, total 30 kg')[0]!.weight_kg).toBeNull();
    expect(readPieces('container 12000x2400x2600')).toEqual([]);
  });
});

describe('the cargo gate', () => {
  it('air and road words (English and Arabic) go to the cargo reader; a container mail does not; a mail naming both sea and air still does', () => {
    expect(looksAirOrRoad('rates for air freight please')).toBe(true);
    expect(looksAirOrRoad('نريد عرض سعر لشحن جوي')).toBe(true);
    expect(looksAirOrRoad('need a truck from Dammam')).toBe(true);
    expect(looksAirOrRoad('نحتاج شاحنة من الدمام')).toBe(true);
    expect(looksAirOrRoad('FCL 2 x 40HC Busan to Doha')).toBe(false);
    expect(looksAirOrRoad('by sea or by air, both prices')).toBe(true);
  });
  it('Arabic enquiry words pass the cheap gate', () => {
    expect(looksLikeEnquiry({ from: 'a@b.example', subject: 'عرض سعر', body: 'نريد عرض سعر لشحن جوي' })).toBe(true);
  });
  it('route text: airports and IATA brackets drop out, Arabic places and من/إلى become English', () => {
    expect(routeText('from Incheon International Airport (ICN) to Hamad Airport')).toMatch(/from Incheon\s+to Hamad/);
    expect(routeText('من انشون الى الدوحة')).toMatch(/from\s+Incheon\s+to\s+Doha/);
  });
});

describe('an emailed air enquiry, read by the rules', () => {
  it('English: mode, route, pieces, weight, urgency, ready date', () => {
    const e = heuristicEnquiry(mail('Urgent air freight quote Incheon to Doha',
      'Hello, please quote air freight from Incheon Airport to Doha, URGENT.\n3 pallets 120x80x100 cm, 150 kg each\n2 cartons 60x50x40 cm, 25 kg each\nCargo: spare parts. Incoterm FOB. Cargo ready 20th Nov.'), ctx)!;
    expect(e).toMatchObject({ mode: 'AIR', origin_country: 'KR', origin_port: 'Incheon', destination_country: 'QA', destination_port: 'Doha', urgency: 'urgent', incoterm: 'FOB', ready_date: '2026-11-20' });
    expect(e.pieces).toEqual([{ qty: 3, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: 150 }, { qty: 2, length_cm: 60, width_cm: 50, height_cm: 40, weight_kg: 25 }]);
    expect(e.flags ?? []).toEqual([]); // air is no longer "set up for sea freight"
  });
  it('Arabic: mode, route, pieces, urgency', () => {
    const e = heuristicEnquiry(mail('عرض سعر شحن جوي', 'نريد عرض سعر لشحن جوي من انشون إلى الدوحة، عاجل. ٣ منصات بأبعاد ١٢٠×٨٠×١٠٠ سم، الوزن ١٢٠٠ كجم. البضاعة: قطع غيار.'), ctx)!;
    expect(e).toMatchObject({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 1200, urgency: 'urgent' });
    expect(e.pieces).toEqual([{ qty: 3, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: null }]);
  });
  it('not urgent when it says so, and no urgency when it says nothing', () => {
    expect(heuristicEnquiry(mail('Air freight', 'Air freight Incheon to Doha, 3 cartons 60x50x40 cm, 80 kg. Not urgent.'), ctx)!.urgency).toBeUndefined();
    expect(heuristicEnquiry(mail('Air freight', 'Air freight Incheon to Doha, 3 cartons 60x50x40 cm, 80 kg.'), ctx)!.urgency).toBeUndefined();
  });
});

describe('an emailed road enquiry, read by the rules', () => {
  it('English full truck: mode FTL, trucks and type', () => {
    const e = heuristicEnquiry(mail('Truck quote Dammam to Doha', 'Need 2 full trucks (tautliner) from Dammam to Doha by road. Cargo: building materials, 40 tons.'), ctx)!;
    expect(e).toMatchObject({ mode: 'FTL', container_count: 2, container_type: 'TAUTLINER', origin_port: 'Dammam', destination_port: 'Doha', weight_kg: 40000 });
  });
  it('English part load: LTL, pallets, weight', () => {
    const e = heuristicEnquiry(mail('LTL Dammam to Doha', 'Please quote a part load by truck from Dammam to Doha: 6 pallets, 2,400 kg.'), ctx)!;
    expect(e).toMatchObject({ mode: 'LTL', pallet_count: 6, weight_kg: 2400, origin_port: 'Dammam', destination_port: 'Doha' });
  });
  it('Arabic full truck', () => {
    const e = heuristicEnquiry(mail('عرض سعر شاحنة', 'نحتاج عرض سعر لنقل بري بشاحنة كاملة من الدمام إلى الدوحة، الوزن ٢٠ طن'), ctx)!;
    expect(e).toMatchObject({ mode: 'FTL', origin_port: 'Dammam', destination_port: 'Doha', weight_kg: 20000 });
  });
  it('a road mail that says neither full truck nor part load leaves the mode blank (it is asked, not guessed)', () => {
    const e = heuristicEnquiry(mail('Road freight', 'Quote for road freight Dammam to Doha, 3,000 kg of tiles.'), ctx);
    expect(e?.mode ?? null).toBeNull();
  });
});

describe('sea mail is read as before', () => {
  it('an FCL mail still reads FCL and has no pieces', () => {
    const e = heuristicEnquiry(mail('Rate request Busan to Doha', 'Please quote 2 x 40HC from Busan to Hamad port. Cargo: auto parts. Incoterm FOB.'), ctx)!;
    expect(e).toMatchObject({ mode: 'FCL', container_count: 2, container_type: '40HC' });
    expect(e.pieces).toBeUndefined();
  });
});
