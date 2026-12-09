/**
 * Ports with two codes in use. UNECE's UN/LOCODE lists one code per place, but forwarders and customers have always written another for some sea ports
 * (Shanghai is "CNSHA" on a booking and "CNSGH" in UNECE's table; in that table CNSHA is Shanghai Hongqiao Airport). On a SEA, road or rail leg every code
 * below means the same place as its canonical code. On an AIR leg a code is read as UNECE has it: CNSHA stays Shanghai Hongqiao Airport.
 *
 * Adding a pair here is a code change on purpose: a wrong pair would make two different places equal, so each is checked against the UNECE table
 * (release 2025-1: all five "other" codes below are airport rows there, and QAMES is not in the table).
 */
/** Only an AIR leg reads a code as UNECE has it. */
export type PortMode = 'sea' | 'air' | 'road' | 'rail';

/** The leg modes of an RFQ lane (rfq_lane.mode) as the place mode they need. */
export function portModeOfLane(mode: 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL'): PortMode {
  return mode === 'AIR' ? 'air' : mode === 'FTL' || mode === 'LTL' ? 'road' : 'sea';
}

/** other code -> the UNECE seaport code (for sea, road and rail legs) */
export const SEA_CODE_ALIASES: Readonly<Record<string, string>> = {
  CNSHA: 'CNSGH', // Shanghai (UNECE lists CNSHA as Shanghai Hongqiao Apt)
  CNSHG: 'CNSGH', // Shanghai Pt (a second seaport entry for the same port)
  CNNGB: 'CNNBO', // Ningbo (UNECE lists CNNGB as Ningbo Lishe Apt)
  CNSZX: 'CNSNZ', // Shenzhen (UNECE lists CNSZX as Shenzhen Baoan Apt)
  CNTAO: 'CNQIN', // Qingdao (UNECE lists CNTAO as Qingdao Jiaodong Apt)
  QAMES: 'QAUMS', // Mesaieed (not in the UNECE table; its entry is Umm Sa'id (Mesaieed))
};

/** The code to store and compare. Not air: an alias becomes its canonical code. Air: as written (upper case, no spaces). */
export function canonicalPortCode(code: string, mode: PortMode = 'sea'): string {
  const c = code.trim().toUpperCase().replace(/\s+/g, '');
  return mode === 'air' ? c : SEA_CODE_ALIASES[c] ?? c;
}

/** Two codes for the same place? Null or empty is never the same as anything. */
export function samePortCode(a: string | null | undefined, b: string | null | undefined, mode: PortMode = 'sea'): boolean {
  return !!a && !!b && canonicalPortCode(a, mode) === canonicalPortCode(b, mode);
}

/**
 * A place name for people (round 5.4, P3): UNECE's "BGN/PCGN1956 - " label prefix is dropped and an all-capitals name is written in title case ("BGN/PCGN1956 - HAMAD" is "Hamad").
 * The one function every screen and every outgoing text uses to show the gazetteer's name of a confirmed place.
 */
export function plainPlaceName(name: string, ascii?: string | null): string {
  const n = (ascii || name).replace(/^BGN\/PCGN\d+\s*-\s*/i, '').split('|')[0]!.trim();
  return n === n.toUpperCase() && /[A-Z]/.test(n) ? n.toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase()) : n;
}
