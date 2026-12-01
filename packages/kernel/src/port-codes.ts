/**
 * Ports with two codes in use. UNECE's UN/LOCODE lists one code per place, but carriers and customers have always written another for some sea ports (Shanghai is "CNSHA" on a booking and "CNSGH" in
 * UNECE's table; CNSHA is, in the UNECE table, Shanghai Hongqiao Airport). On a SEA leg every code in the table below means the same place as its canonical code and compares equal to it everywhere a
 * port code is compared (consistency checks, file-match, leg matching, quote lanes). On an AIR leg the code is read as UNECE has it: CNSHA stays Shanghai Hongqiao Airport.
 *
 * The raw text and the raw code stay as extracted (the document, the leg's typed port); what is saved for matching is the canonical code. Adding a pair here is a code change on purpose: a wrong pair would make two
 * different places equal, so each one is checked against the UNECE table (docs/plans/PORT-CODES.md).
 */
/** Only an AIR leg reads a code as UNECE has it; sea, road and rail legs use the seaport codes. */
export type PortMode = 'sea' | 'air' | 'road' | 'rail';

/** other code -> the UNECE seaport code (for sea legs) */
export const SEA_CODE_ALIASES: Readonly<Record<string, string>> = {
  CNSHA: 'CNSGH', // Shanghai (UNECE lists CNSHA as Shanghai Hongqiao Apt)
  CNSHG: 'CNSGH', // Shanghai Pt (a second seaport entry for the same port)
  CNNGB: 'CNNBO', // Ningbo (UNECE lists CNNGB as Ningbo Lishe Apt)
  CNSZX: 'CNSNZ', // Shenzhen (UNECE lists CNSZX as Shenzhen Baoan Apt)
  CNTAO: 'CNQIN', // Qingdao (UNECE lists CNTAO as Qingdao Jiaodong Apt)
  QAMES: 'QAUMS', // Mesaieed (not in the UNECE table; its entry is Umm Sa'id (Mesaieed))
};

/** The code to store and compare. Sea (the default): an alias becomes its canonical code. Air: as written. */
export function canonicalPortCode(code: string, mode: PortMode = 'sea'): string {
  const c = code.trim().toUpperCase().replace(/\s+/g, '');
  return mode === 'air' ? c : SEA_CODE_ALIASES[c] ?? c;
}

/** Two codes for the same place? Null or empty is never the same as anything. */
export function samePortCode(a: string | null | undefined, b: string | null | undefined, mode: PortMode = 'sea'): boolean {
  return !!a && !!b && canonicalPortCode(a, mode) === canonicalPortCode(b, mode);
}
