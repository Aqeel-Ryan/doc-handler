// Decision 16: a partner sees the shipper's details ONLY in the booking confirmation. So no other writer of partner text may read the RFQ's parties: this scan finds every read of rfq_party in the source and fails when a
// file outside the list below reads it (a new writer of a partner request, reminder, follow-up or protection message cannot slip a party in). Not a test of behaviour: the db tests drive the writers.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../..');
const files: string[] = [];
(function walk(d: string) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', 'reference', '.git', '.results', '.report', '.logs', 'test'].includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx|mjs)$/.test(e.name) && !/\.test\.ts$/.test(p)) files.push(p);
  }
})(root);
const READS = new Set([
  'packages/sanctions/src/service/parties.ts',   // the parties of an RFQ (set, read, screened)
  'packages/sanctions/src/service/screen.ts',    // screened with the RFQ
  'packages/sanctions/src/service/rfq-parties.ts',
  'packages/sanctions/src/service/panel.ts',
  'packages/intake/src/service/image-rfq.ts',    // the image read writes them
  'packages/intake/src/inbox/panel.ts',          // the inbox panel shows them to the person (never writes mail)
  'packages/sourcing/src/service/customer-guard.ts',   // the booking confirmation's guard (decision 16)
  'packages/outcome/src/service/booking.ts',     // the Booking card and the booking readiness
  'packages/outcome/src/service/handover.ts',    // the hand-over documents (internal)
  'packages/kernel/src/booking-state.ts',        // readiness of the booking confirmation
  'packages/llm/src/shield/db-source.ts',        // the name shield's dictionary (decision 28): the names are HIDDEN from the model, kept in memory, never written anywhere
]);
describe('who reads the parties of an RFQ', () => {
  it('only the booking confirmation\'s own code, the screens and the sanctions screening read rfq_party', () => {
    const readers = files.filter((f) => /\b(FROM|JOIN)\s+rfq_party\b/i.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(root, f)).sort();
    expect(readers.filter((f) => !READS.has(f)), 'a file reads rfq_party that is not on the list: if it writes partner text it must not (decision 16)').toEqual([]);
  });
  it('no writer of a partner request, reminder or follow-up reads a party', () => {
    for (const f of ['packages/sourcing/src/service/sourcing.ts', 'packages/sourcing/src/service/chase.ts', 'packages/sourcing/src/service/replies.ts', 'packages/sourcing/src/service/thread-reply.ts', 'packages/sourcing/src/service/request-text.ts', 'packages/aqeel/src/service/tools.ts']) {
      expect(/rfq_party|bookingParties/.test(fs.readFileSync(path.join(root, f), 'utf8')), f).toBe(false);
    }
  });
});
