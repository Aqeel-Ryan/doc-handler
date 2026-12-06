import { describe, expect, it } from 'vitest';
import { accuracy, matrixOf, mismatchText, runSet, tableText, type Class } from './fixtures/sort-heldout-run.ts';

/**
 * THE HELD-OUT TEST OF THE SORTER (docs/records/SORTER-HELDOUT.md; the report script is tools/scripts/sort-heldout-report.ts).
 * The fixtures were written BLIND by another agent, with their expected classes fixed before any run. Set A was used to fix the rules; set B was run ONCE, untouched, and is informational only.
 * (Named `.unit.test.ts` so that `pnpm test:unit` picks it up.)
 */

/** Set A after the rules were fixed against it: every mail but these is sorted as expected, and these three are pinned to what they get (a change either way must be a deliberate edit here). */
const A_KNOWN: Record<string, { expected: Class; sorted: Class; why: string }> = {
};

describe('sort held-out, set A (regression: the achieved result is pinned)', () => {
  it('every mail is sorted as expected (the three partner replies are "Partner reply, not linked", decision 41)', async () => {
    const rows = await runSet('a');
    expect(rows).toHaveLength(40);
    const wrong = rows.filter((r) => r.f.expected !== r.sorted);
    for (const r of rows) {
      const known = A_KNOWN[r.f.id];
      if (known) expect({ id: r.f.id, expected: r.f.expected, sorted: r.sorted }, known.why).toEqual({ id: r.f.id, expected: known.expected, sorted: known.sorted });
      else expect(r.sorted, `${r.f.id} (${r.f.kind}) should be ${r.f.expected}: ${mismatchText(wrong)}`).toBe(r.f.expected);
    }
    expect(accuracy(rows)).toEqual({ right: 40, of: 40 });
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
};
describe('sort held-out, set B (regression, with set A)', () => {
  it('every mail is sorted as expected; no RFQ is ordinary, no ordinary mail is an RFQ', async () => {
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
    expect(accuracy(rows)).toEqual({ right: 40, of: 40 });
    if (process.env.SORT_HELDOUT_PRINT === '1') console.info(`${tableText('SET B', rows)}\n${mismatchText(rows)}`);
  });
});

/** Set C (6 Dec 2026): run ONCE, untouched (1 RFQ ordinary: C28, 0 ordinary as an RFQ), then B1 (an auto-generated mail is no verdict by itself; Arabic request words added) turned C07, C27 and C28 into RFQs. Pinned as it is now (docs/records/SORTER-HELDOUT.md). */
const C_KNOWN: Record<string, { sorted: Class; why: string }> = {
  C12: { sorted: 'POSSIBLE_RFQ', why: 'a PDF-only enquiry waits for a click (answer 1)' },
};
describe('sort held-out, set C (regression, run once untouched)', () => {
  it('39 of 40 as expected; the one known is pinned; no RFQ is ordinary and no ordinary mail is an RFQ', async () => {
    const rows = await runSet('c');
    expect(rows).toHaveLength(40);
    for (const r of rows) {
      const k = C_KNOWN[r.f.id];
      if (k) expect(r.sorted, k.why).toBe(k.sorted);
      else expect(r.sorted, `${r.f.id} (${r.f.kind})`).toBe(r.f.expected);
    }
    const m = matrixOf(rows);
    expect(m.RFQ.ORDINARY).toBe(0);
    expect(m.ORDINARY.RFQ).toBe(0);
    expect(accuracy(rows)).toEqual({ right: 39, of: 40 });
    expect(rows.filter((r) => r.f.expected === 'ORDINARY' && r.sorted === 'POSSIBLE_RFQ'), 'no mail that is not an RFQ is shown as a Possible RFQ (decision 40)').toEqual([]);
  });
});

/** Set D (6 Dec 2026): written blind, run ONCE, untouched: 34 of 40; 1 RFQ ordinary (D13), 0 ordinary as an RFQ, 3 mails that are not RFQs shown as Possible (D29, D30, D35). Pinned as it came. */
const D_KNOWN: Record<string, { sorted: Class; why: string }> = {
  D03: { sorted: 'POSSIBLE_RFQ', why: 'details only in an attachment: a person clicks' },
  D13: { sorted: 'ORDINARY', why: 'the one lost RFQ (Arabic, details in an attachment, no request word the lists know)' },
  D27: { sorted: 'ORDINARY', why: 'an ambiguous "can you handle" question the lane-question words do not cover' },
  D29: { sorted: 'POSSIBLE_RFQ', why: 'a known customer mentions freight and asks nothing' },
  D30: { sorted: 'POSSIBLE_RFQ', why: 'an invoice that also contains a rate-ask phrase' },
  D35: { sorted: 'POSSIBLE_RFQ', why: 'cargo figures and a shipping word in a note that asks nothing' },
};
describe('sort held-out, set D (regression, run once untouched)', () => {
  it('34 of 40; the six known are pinned; one RFQ ordinary, none ordinary-as-RFQ, three non-RFQ shown as Possible', async () => {
    const rows = await runSet('d');
    expect(rows).toHaveLength(40);
    for (const r of rows) { const k = D_KNOWN[r.f.id]; if (k) expect(r.sorted, k.why).toBe(k.sorted); else expect(r.sorted, `${r.f.id} (${r.f.kind})`).toBe(r.f.expected); }
    const m = matrixOf(rows);
    expect(m.RFQ.ORDINARY).toBe(1); expect(m.ORDINARY.RFQ).toBe(0);
    expect(accuracy(rows)).toEqual({ right: 34, of: 40 });
  });
});
