import { describe, expect, it } from 'vitest';
import { accuracy, matrixOf, mismatchText, runSet, tableText, type Class } from './fixtures/sort-heldout-run.ts';

/**
 * THE HELD-OUT TEST OF THE SORTER (docs/records/SORTER-HELDOUT.md; the report script is tools/scripts/sort-heldout-report.ts).
 * The fixtures were written BLIND by another agent, with their expected classes fixed before any run. Set A was used to fix the rules; set B was run ONCE, untouched, and is informational only.
 * (Named `.unit.test.ts` so that `pnpm test:unit` picks it up.)
 */

/** Set A after the rules were fixed against it: every mail but these is sorted as expected, and these three are pinned to what they get (a change either way must be a deliberate edit here). */
const A_KNOWN: Record<string, { expected: Class; sorted: Class; why: string }> = {
  A24: { expected: 'PARTNER_REPLY', sorted: 'POSSIBLE_RFQ', why: 'the partner replies to a rate request WE sent; its Message-ID is not among the fixture context\'s held ids (production holds every id MARSA sent in rfq_mail_link), so the mail is not linked' },
  A25: { expected: 'PARTNER_REPLY', sorted: 'POSSIBLE_RFQ', why: 'same as A24' },
  A26: { expected: 'PARTNER_REPLY', sorted: 'POSSIBLE_RFQ', why: 'same as A24' },
};

describe('sort held-out, set A (regression: the achieved result is pinned)', () => {
  it('every mail but the three known ones is sorted as expected; the three are pinned', async () => {
    const rows = await runSet('a');
    expect(rows).toHaveLength(40);
    const wrong = rows.filter((r) => r.f.expected !== r.sorted);
    for (const r of rows) {
      const known = A_KNOWN[r.f.id];
      if (known) expect({ id: r.f.id, expected: r.f.expected, sorted: r.sorted }, known.why).toEqual({ id: r.f.id, expected: known.expected, sorted: known.sorted });
      else expect(r.sorted, `${r.f.id} (${r.f.kind}) should be ${r.f.expected}: ${mismatchText(wrong)}`).toBe(r.f.expected);
    }
    expect(accuracy(rows)).toEqual({ right: 37, of: 40 });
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

/** Set B, now used (owner, 5 Dec 2026: set B moves to the regression tests with set A): every mail but these four is sorted as expected, and these four are pinned. */
const B_KNOWN: Record<string, { expected: Class; sorted: Class; why: string }> = {
  B24: { expected: 'PARTNER_REPLY', sorted: 'POSSIBLE_RFQ', why: 'a partner reply whose Message-ID the fixture context does not hold (P4: a reply that cannot be linked): nothing is built for it' },
  B25: { expected: 'PARTNER_REPLY', sorted: 'POSSIBLE_RFQ', why: 'same as B24' },
  B26: { expected: 'PARTNER_REPLY', sorted: 'POSSIBLE_RFQ', why: 'same as B24' },
  B31: { expected: 'ORDINARY', sorted: 'POSSIBLE_RFQ', why: 'Auto-Submitted: auto-generated with no list header and a sign in the subject is a Possible RFQ (owner\'s answer 2)' },
};
describe('sort held-out, set B (regression, with set A)', () => {
  it('every mail but the four known ones is sorted as expected; no RFQ is ordinary, no ordinary mail is an RFQ', async () => {
    const rows = await runSet('b');
    expect(rows).toHaveLength(40);
    for (const r of rows) {
      const k = B_KNOWN[r.f.id];
      if (k) expect({ id: r.f.id, sorted: r.sorted }, k.why).toEqual({ id: r.f.id, sorted: k.sorted });
      else expect(r.sorted, `${r.f.id} (${r.f.kind})`).toBe(r.f.expected);
    }
    const m = matrixOf(rows);
    expect(m.RFQ.ORDINARY).toBe(0);
    expect(m.ORDINARY.RFQ).toBe(0);
    expect(accuracy(rows)).toEqual({ right: 36, of: 40 });
    if (process.env.SORT_HELDOUT_PRINT === '1') console.info(`${tableText('SET B', rows)}\n${mismatchText(rows)}`);
  });
});

/** Set C (6 Dec 2026): run ONCE, untouched; 1 RFQ ordinary (C28), 0 ordinary as an RFQ. Pinned as it came: a change either way is a deliberate edit here (docs/records/SORTER-HELDOUT.md). */
const C_KNOWN: Record<string, { sorted: Class; why: string }> = {
  C07: { sorted: 'POSSIBLE_RFQ', why: 'purchasing system, auto-generated: a subject sign makes a Possible RFQ, never an RFQ (answer 2)' },
  C12: { sorted: 'POSSIBLE_RFQ', why: 'a PDF-only enquiry waits for a click (answer 1)' },
  C20: { sorted: 'POSSIBLE_RFQ', why: 'a supplier\'s offer with shipping words and cargo figures' },
  C27: { sorted: 'POSSIBLE_RFQ', why: 'a colleague\'s instruction the rules do not read as a price ask' },
  C28: { sorted: 'ORDINARY', why: 'the one lost RFQ: an auto-generated mail with no sign in the subject is ordinary (answer 2)' },
  C36: { sorted: 'POSSIBLE_RFQ', why: 'personal chatter with a shipping word' },
  C39: { sorted: 'POSSIBLE_RFQ', why: 'an arrival notice with shipping words' },
};
describe('sort held-out, set C (regression, run once untouched)', () => {
  it('33 of 40 as expected; the seven known are pinned; one RFQ is ordinary and no ordinary mail is an RFQ', async () => {
    const rows = await runSet('c');
    expect(rows).toHaveLength(40);
    for (const r of rows) {
      const k = C_KNOWN[r.f.id];
      if (k) expect(r.sorted, k.why).toBe(k.sorted);
      else expect(r.sorted, `${r.f.id} (${r.f.kind})`).toBe(r.f.expected);
    }
    const m = matrixOf(rows);
    expect(m.RFQ.ORDINARY).toBe(1);
    expect(m.ORDINARY.RFQ).toBe(0);
    expect(accuracy(rows)).toEqual({ right: 33, of: 40 });
  });
});
