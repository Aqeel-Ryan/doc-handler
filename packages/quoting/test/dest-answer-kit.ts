// Round 5.0 (docs/records/DESTINATION-CHARGES.md rows R and Q): a partner quote that says nothing of the destination charges is ASKED about on choosing. Tests that are not about that question record, for
// each quote they make, the answer a person gives on the screen ("Not included"), so the destination is what they test: our tariff fills it, or it is a gap stated as not included.
import type { Tx } from '@spot/db';

export async function personSaysNotIncluded(tx: Tx, rfqId: string, quoteId: string): Promise<void> {
  const rec = { field: 'dest_charges', option_id: '00000000-0000-0000-0000-000000000000', quote_ids: [quoteId], answer: 'not_included', by: 'user:test', at: new Date(0).toISOString(), destination: '', basis: 'person' };
  await tx.query(`UPDATE rfq SET coverage_confirmed = coverage_confirmed || $2::jsonb WHERE id = $1`, [rfqId, JSON.stringify([rec])]);
}
