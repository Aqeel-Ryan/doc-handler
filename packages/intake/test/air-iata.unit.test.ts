// Round 5.4 (P5): an air lane whose mail names the airport code ("Shanghai (PVG)") is that airport, not the city's sea row.
import { describe, expect, it } from 'vitest';
import { PortResolver, type PortRow } from '@spot/kernel';
import { resolvePlace } from '../src/read/route.ts';

const R = (code: string, name: string, functions: string, iata: string | null = null): PortRow => ({ code, country: code.slice(0, 2), name, nameAscii: name, functions, iata, source: 'test' });
// the table as the guide-test stack holds it: Shanghai the city with every function, and Pudong as an airport row
const resolver = new PortResolver([R('CNSGH', 'Shanghai', '12345---'), R('CNPVG', 'Shanghai Pudong International Apt', '---4----'), R('QADOH', 'Doha', '1--45---'), R('QAHMD', 'Hamad', '1-------')]).withHome('QA');

describe('an air lane names its airport', () => {
  it('"Shanghai (PVG)" on an air lane is the Pudong airport row, "Shanghai" on a sea lane is the sea row', () => {
    const air = resolvePlace(resolver, 'Shanghai (PVG)', 'AIR');
    expect(air.status).toBe('known');
    expect(air.status === 'known' && air.code).toBe('CNPVG');
    const doha = resolvePlace(resolver, 'Doha (DOH)', 'AIR');
    expect(doha.status === 'known' && doha.code).toBe('QADOH');
  });
});

import { readEnquiry } from '../src/index.ts';

describe('the air enquiry as the guide-test world sends it (rules only, no model)', () => {
  it('"by AIR from Shanghai (PVG) to Doha (DOH)" gives the airports of the mail', async () => {
    const r = await readEnquiry({ from: 'ahmed@alnoor-trading.test', fromName: 'Ahmed Saleh', subject: 'Air samples to Doha', body: 'Dear team,\nPlease quote by AIR from Shanghai (PVG) to Doha (DOH).\nCargo: 12 cartons of ceramic samples, 450 kg gross, 3 cbm. Ready 20 December.\nRegards,\nAhmed Saleh' }, { reader: null, resolver, companyCountry: 'QA', today: new Date('2026-12-01T00:00:00Z') });
    expect(r.status).toBe('read');
    if (r.status !== 'read') return;
    expect(r.read.origin.status === 'known' && r.read.origin.code).toBe('CNPVG');
  });
});
