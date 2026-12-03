import type { Tx } from '@spot/db';
import { fullKey } from './port-resolver.ts';

/**
 * The starting set of place aliases a new company gets for the main Gulf seaports (source "starter"). They are visible and editable in Settings.
 * Each one names a place that people write in a way UN/LOCODE does not spell. A code that is not in the loaded UN/LOCODE table is skipped, never invented.
 * Checked against the table's own name for each code (3 Dec 2026). Left out because the name is not that port or is ambiguous: "Mina Rashid" (the table also has Port Rashid, AEPRA), "Yanbu Port" (commercial SAYNB or industrial SAYBI), "King Abdullah Port" (the table's name is "King Abdullah City").
 * "Doha port" is NOT here on purpose: it is Doha or Hamad Port, so it stays a question (DEFAULT_QUESTION_HINTS in port-resolver.ts).
 */
export const STARTER_ALIASES: ReadonlyArray<{ written: string; locode: string }> = [
  // Qatar
  { written: 'Hamad Port', locode: 'QAHMD' }, { written: 'Port of Hamad', locode: 'QAHMD' }, { written: 'Hamad Port Qatar', locode: 'QAHMD' },
  { written: 'Mesaieed', locode: 'QAUMS' }, { written: 'Mesaieed Port', locode: 'QAUMS' }, { written: 'Umm Said', locode: 'QAUMS' },
  // United Arab Emirates
  { written: 'Jebel Ali Port', locode: 'AEJEA' }, { written: 'Port of Jebel Ali', locode: 'AEJEA' },
  { written: 'Khalifa Port', locode: 'AEKHL' }, { written: 'Zayed Port', locode: 'AEMZD' }, { written: 'Mina Zayed', locode: 'AEMZD' },
  { written: 'Khalid Port', locode: 'AEMKH' }, { written: 'Port Khalid', locode: 'AEMKH' },
  { written: 'Khor Fakkan Port', locode: 'AEKLF' },
  // Saudi Arabia
  { written: 'Jeddah Islamic Port', locode: 'SAJED' }, { written: 'Jeddah Port', locode: 'SAJED' },
  { written: 'Dammam Port', locode: 'SADMM' }, { written: 'King Abdulaziz Port', locode: 'SADMM' },
  { written: 'Jubail Port', locode: 'SAJUB' }, { written: 'Jubail Commercial Port', locode: 'SAJUB' },
  
  // Kuwait
  { written: 'Shuwaikh Port', locode: 'KWSWK' }, { written: 'Shuaiba Port', locode: 'KWSAA' },
  // Oman
  { written: 'Sohar Port', locode: 'OMSOH' }, { written: 'Salalah Port', locode: 'OMSLL' }, { written: 'Duqm Port', locode: 'OMDQM' },
];

/** Gives a company the starting set. Safe to run again: it never changes an alias that is already there, and skips codes the table does not hold. Returns how many it added. */
export async function applyStarterAliases(tx: Tx): Promise<number> {
  let added = 0;
  for (const a of STARTER_ALIASES) {
    const r = await tx.query(
      `INSERT INTO company_port_alias (tenant_id, alias_norm, locode, source, confirmed_by)
       SELECT app_current_tenant(), $1, code, 'starter', 'system:starter' FROM ref_unlocode WHERE code = $2
       ON CONFLICT (tenant_id, alias_norm) DO NOTHING`, [fullKey(a.written), a.locode]);
    added += r.rowCount ?? 0;
  }
  return added;
}
