// The lane's two ends for each case of the blind partner set (round 4.0 W3 review). The blind set's JSON (partner-blind-30.json, written by the blind-set writer) is left as written:
// its lanes hold only the equipment, and placesOfCase (fixtures/partner-cases/run.ts) refuses a case without both ends. These are taken from each reply's subject line, as written
// there (a code such as "JEA" or "DXB" is kept as the name). The request text sent to the model does not read them (askedFor), so no recording changes. REVIEW-LATER, 2026-12-08, 4.0 W3.
import type { PartnerCase } from '../partner-cases/types.ts';

export const BLIND_PLACES: Readonly<Record<string, readonly [origin: string, destination: string]>> = {
  pb01: ['Shanghai', 'Jebel Ali'], pb02: ['Nhava Sheva', 'Dammam'], pb03: ['Ningbo', 'Sohar'], pb04: ['Qingdao', 'Jeddah'], pb05: ['JEA', 'MBA'],
  pb06: ['Shenzhen', 'Riyadh'], pb07: ['Busan', 'Riyadh dry port'], pb08: ['ANR', 'AQJ'], pb09: ['SHA', 'JEA'], pb10: ['Hamburg', 'Dammam'],
  pb11: ['Chennai', 'Doha'], pb12: ['Ambarli', 'Jeddah'], pb13: ['Milan', 'Kuwait'], pb14: ['Mundra', 'Sohar'], pb15: ['FRA', 'DXB'],
  pb16: ['HKG', 'RUH'], pb17: ['BOM', 'BAH'], pb18: ['KUL', 'JED'], pb19: ['CDG', 'AMM'], pb20: ['Seoul', 'DXB'],
  pb21: ['DMM', 'RUH'], pb22: ['Jebel Ali', 'Riyadh'], pb23: ['Jeddah', 'Medina'], pb24: ['Sohar', 'Dubai Al Quoz'], pb25: ['Kuwait', 'Dammam'],
  pb26: ['Aqaba', 'Amman'], pb27: ['Tianjin', 'Umm Qasr'], pb28: ['Ho Chi Minh', 'Jebel Ali'], pb29: ['BKK', 'DMM'], pb30: ['Riyadh', 'Dammam'],
};

/** The case with its lane's two ends added to the equipment (as in the held-out set). A case with no entry here is refused. */
export function withBlindPlaces(c: PartnerCase): PartnerCase {
  const p = BLIND_PLACES[c.id];
  if (!p) throw new Error(`blind partner case ${c.id}: no lane places in fixtures/partner-blind/places.ts`);
  return { ...c, lane: { ...c.lane, equipment: { ...c.lane.equipment, origin: p[0], destination: p[1] } } };
}
