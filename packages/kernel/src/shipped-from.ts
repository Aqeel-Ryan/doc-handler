/**
 * Where cargo was shipped DIRECTLY from, by how it travelled (a duty exemption for GCC-origin goods needs direct shipment from the origin country):
 *   sea (FCL, LCL): the country of the port of loading (its UN/LOCODE prefix);
 *   air: the country of the airport of departure on the air waybill (an IATA code from the table below, a UN/LOCODE, or a country named in the text);
 *   road (FTL, LTL): the country where the goods were taken over, on the CMR (a country named or an ISO code in the text of "place of taking over").
 * A place that cannot be resolved is NOT guessed: the answer is null and the check says what is missing.
 */
export type TravelMode = 'sea' | 'air' | 'road';
export const travelModeOf = (jobMode: string | null | undefined): TravelMode => { const m = (jobMode ?? '').toUpperCase(); return m === 'AIR' ? 'air' : m === 'FTL' || m === 'LTL' ? 'road' : 'sea'; };

/** Airports by IATA code: the GCC's and the usual origins of cargo into it. A code not here is not guessed. */
export const AIRPORT_COUNTRY: Readonly<Record<string, string>> = {
  DOH: 'QA', DIA: 'QA', DXB: 'AE', DWC: 'AE', AUH: 'AE', SHJ: 'AE', RKT: 'AE', FJR: 'AE', RUH: 'SA', JED: 'SA', DMM: 'SA', MED: 'SA', KWI: 'KW', BAH: 'BH', MCT: 'OM', SLL: 'OM',
  PEK: 'CN', PKX: 'CN', PVG: 'CN', SHA: 'CN', CAN: 'CN', SZX: 'CN', CTU: 'CN', HKG: 'HK', TPE: 'TW', ICN: 'KR', PUS: 'KR', NRT: 'JP', HND: 'JP', KIX: 'JP', SIN: 'SG', BKK: 'TH', KUL: 'MY', CGK: 'ID', SGN: 'VN', HAN: 'VN', MNL: 'PH',
  BOM: 'IN', DEL: 'IN', MAA: 'IN', BLR: 'IN', HYD: 'IN', CCU: 'IN', COK: 'IN', KHI: 'PK', LHE: 'PK', ISB: 'PK', DAC: 'BD', CMB: 'LK',
  LHR: 'GB', LGW: 'GB', MAN: 'GB', CDG: 'FR', FRA: 'DE', MUC: 'DE', AMS: 'NL', BRU: 'BE', LIE: 'BE', MXP: 'IT', FCO: 'IT', MAD: 'ES', BCN: 'ES', ZRH: 'CH', VIE: 'AT', IST: 'TR', SAW: 'TR', ATH: 'GR', WAW: 'PL',
  CAI: 'EG', AMM: 'JO', BEY: 'LB', BGW: 'IQ', IKA: 'IR', NBO: 'KE', ADD: 'ET', JNB: 'ZA', CMN: 'MA', LOS: 'NG',
  JFK: 'US', EWR: 'US', ORD: 'US', LAX: 'US', MIA: 'US', ATL: 'US', DFW: 'US', IAH: 'US', YYZ: 'CA', SYD: 'AU', MEL: 'AU',
};
const COUNTRY_WORDS: Record<string, string> = { qatar: 'QA', 'united arab emirates': 'AE', uae: 'AE', emirates: 'AE', 'saudi arabia': 'SA', ksa: 'SA', saudi: 'SA', kuwait: 'KW', bahrain: 'BH', oman: 'OM', china: 'CN', india: 'IN', turkey: 'TR', türkiye: 'TR', germany: 'DE', japan: 'JP', 'south korea': 'KR', korea: 'KR', italy: 'IT', spain: 'ES', france: 'FR', 'united states': 'US', usa: 'US', 'united kingdom': 'GB', uk: 'GB', pakistan: 'PK', egypt: 'EG', jordan: 'JO', iran: 'IR', iraq: 'IQ', lebanon: 'LB', netherlands: 'NL', belgium: 'BE', thailand: 'TH', vietnam: 'VN', malaysia: 'MY', indonesia: 'ID', singapore: 'SG' };
const ISO_OK = new Set([...Object.values(COUNTRY_WORDS), ...Object.values(AIRPORT_COUNTRY)]);

/** A country named in free text: a known country name, or a two-letter ISO code as the last word ("Riyadh, SA"). */
export function countryInText(text: string | null | undefined): string | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  const low = t.toLowerCase().replace(/[().]/g, ' ').replace(/\s+/g, ' ');
  for (const [name, iso] of Object.entries(COUNTRY_WORDS).sort((a, b) => b[0].length - a[0].length)) if (new RegExp(`(^|[^a-z])${name.replace(/ /g, ' ')}([^a-z]|$)`).test(low)) return iso;
  const last = t.split(/[\s,/-]+/).filter(Boolean).pop()!;
  return /^[A-Za-z]{2}$/.test(last) && ISO_OK.has(last.toUpperCase()) ? last.toUpperCase() : null;
}

/** The country an air waybill's airport of departure is in. */
export function airportCountry(text: string | null | undefined): string | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  const code = /\b([A-Za-z]{3})\b/.exec(t.toUpperCase())?.[1];
  if (/^[A-Za-z]{2}[A-Za-z0-9]{3}$/.test(t) && ISO_OK.has(t.slice(0, 2).toUpperCase())) return t.slice(0, 2).toUpperCase(); // a UN/LOCODE
  if (code && AIRPORT_COUNTRY[code]) return AIRPORT_COUNTRY[code]!;
  return countryInText(t);
}

export interface ShippedFrom { country: string | null; mode: TravelMode; basis: string; missing: string | null }
export function shippedFrom(i: { mode: string | null | undefined; portOfLoading?: string | null; airportOfDeparture?: string | null; cmrPlaceTakenOver?: string | null }): ShippedFrom {
  const mode = travelModeOf(i.mode);
  if (mode === 'air') {
    const c = airportCountry(i.airportOfDeparture);
    return { country: c, mode, basis: `the airport of departure${i.airportOfDeparture ? ` (${i.airportOfDeparture.trim()})` : ''}`, missing: c ? null : i.airportOfDeparture ? 'The airport of departure on the air waybill is not one MARSA can place in a country.' : 'There is no air waybill with an airport of departure on the file.' };
  }
  if (mode === 'road') {
    const c = countryInText(i.cmrPlaceTakenOver);
    return { country: c, mode, basis: `where the goods were taken over${i.cmrPlaceTakenOver ? ` (${i.cmrPlaceTakenOver.trim()})` : ''}`, missing: c ? null : i.cmrPlaceTakenOver ? 'The place of taking over on the CMR does not name a country MARSA knows.' : 'There is no CMR with a place of taking over on the file.' };
  }
  const t = i.portOfLoading?.trim() ?? '';
  const ok = /^[A-Za-z]{2}[A-Za-z0-9]{3}$/.test(t);
  return { country: ok ? t.slice(0, 2).toUpperCase() : null, mode, basis: `the port of loading${t ? ` (${t})` : ''}`, missing: ok ? null : 'The port of loading is not known as a UN/LOCODE.' };
}

/** The regimes that suspend duty and tax and so need a guarantee, until a country's profile lists its own (to be confirmed per country: docs/END-CHECKLIST.md). */
export const GUARANTEE_REGIMES_DEFAULT: readonly string[] = ['temporary_admission', 'bonded_entry', 'transit'];
