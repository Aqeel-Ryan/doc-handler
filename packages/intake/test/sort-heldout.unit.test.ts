import { describe, expect, it } from 'vitest';
import { accuracy, matrixOf, mismatchText, runSet, tableText, type Class } from './fixtures/sort-heldout-run.ts';

/**
 * THE HELD-OUT TEST OF THE SORTER (docs/records/SORTER-HELDOUT.md; the report script is tools/scripts/sort-heldout-report.ts).
 * The fixtures were written BLIND by another agent, with their expected classes fixed before any run. Set A was used to fix the rules; set B was run ONCE, untouched, and is informational only.
 * (Named `.unit.test.ts` so that `pnpm test:unit` picks it up.)
 */

/** Set A after the rules were fixed against it: every mail but these is sorted as expected, and these five are pinned to what they get (a change either way must be a deliberate edit here). */
const A_KNOWN: Record<string, { expected: Class; sorted: Class; why: string }> = {
  A24: { expected: 'PARTNER_REPLY', sorted: 'POSSIBLE_RFQ', why: 'the partner replies to a rate request WE sent; its Message-ID is not among the fixture context\'s held ids (production holds every id MARSA sent in rfq_mail_link), so the mail is not linked' },
  A25: { expected: 'PARTNER_REPLY', sorted: 'POSSIBLE_RFQ', why: 'same as A24' },
  A26: { expected: 'PARTNER_REPLY', sorted: 'POSSIBLE_RFQ', why: 'same as A24' },
  A27: { expected: 'ORDINARY', sorted: 'POSSIBLE_RFQ', why: 'a bulk header with a sign in the subject is the owner-accepted quiet "probably not RFQ" mark (class sign, never stored)' },
  A30: { expected: 'ORDINARY', sorted: 'POSSIBLE_RFQ', why: 'invoice words in the COMMON mailbox are a sign by the existing rule weak_in_common_mailbox (docs/records/INBOX-3B.md); the fixture calls it ordinary' },
};

describe('sort held-out, set A (regression: the achieved result is pinned)', () => {
  it('every mail but the five known ones is sorted as expected; the five are pinned', async () => {
    const rows = await runSet('a');
    expect(rows).toHaveLength(40);
    const wrong = rows.filter((r) => r.f.expected !== r.sorted);
    for (const r of rows) {
      const known = A_KNOWN[r.f.id];
      if (known) expect({ id: r.f.id, expected: r.f.expected, sorted: r.sorted }, known.why).toEqual({ id: r.f.id, expected: known.expected, sorted: known.sorted });
      else expect(r.sorted, `${r.f.id} (${r.f.kind}) should be ${r.f.expected}: ${mismatchText(wrong)}`).toBe(r.f.expected);
    }
    expect(accuracy(rows)).toEqual({ right: 35, of: 40 });
  });

  it('the costly errors are zero: no RFQ is sorted ordinary (a lost RFQ), no ordinary mail becomes an RFQ (a wrong RFQ), no RFQ is only a Possible RFQ', async () => {
    const m = matrixOf(await runSet('a'));
    expect(m.RFQ).toEqual({ RFQ: 23, POSSIBLE_RFQ: 0, PARTNER_REPLY: 0, ORDINARY: 0 });
    expect(m.ORDINARY.RFQ).toBe(0);
    expect(m.POSSIBLE_RFQ).toEqual({ RFQ: 0, POSSIBLE_RFQ: 2, PARTNER_REPLY: 0, ORDINARY: 0 });
  });

  it('the common and the personal mailbox, and both languages, are each right on every RFQ', async () => {
    const rows = await runSet('a');
    for (const mb of ['common', 'personal'] as const) for (const l of ['en', 'ar'] as const) {
      const rfqs = rows.filter((r) => r.f.mailbox === mb && r.f.language === l && r.f.expected === 'RFQ');
      expect(rfqs.length, `${mb} ${l}`).toBeGreaterThan(0);
      expect(rfqs.every((r) => r.sorted === 'RFQ'), `${mb} ${l}`).toBe(true);
    }
  });
});

describe('sort held-out, set B (INFORMATIONAL: never fails the suite; the numbers are in docs/records/SORTER-HELDOUT.md)', () => {
  it('runs and reports; set B was run once, untouched, with no rule change before or after', async () => {
    const rows = await runSet('b');
    expect(rows).toHaveLength(40);   // the only assertion: the set was read and sorted. The result is not a gate.
    if (process.env.SORT_HELDOUT_PRINT === '1') console.info(`${tableText('SET B', rows)}\n${mismatchText(rows)}`);
  });
});
