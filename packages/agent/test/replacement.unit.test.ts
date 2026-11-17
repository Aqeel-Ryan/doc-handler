import { describe, expect, it } from 'vitest';
import type { ReplacementChange, ReplacementPreview } from '@marsa/module-consistency';
import { ACCEPT_MAX_CHANGES, matchingCount, replacementCard, type ContactRow, type Draft } from '../src/build.ts';
import { validateCard, type NewCard } from '../src/cards.ts';

const now = new Date('2026-11-16T08:00:00Z');
const contact: ContactRow = { party_role: 'shipper', name: 'Li Wei', email: 'docs@ningbo-hardware.example' };
const draft: Draft = { subject: 'MRS-4448: packing list gross weight', body: 'Dear Li Wei, the corrected packing list still shows 27,240.00 kg.' };

const weight: ReplacementChange = { path: 'cargo.gross_weight_kg', label: 'Gross weight', before: '27,240.00', after: '27,800.00', unit: 'kg' };
const packages: ReplacementChange = { path: 'cargo.package_count', label: 'Packages', before: '460', after: '462', unit: null };
const consignee: ReplacementChange = { path: 'parties.consignee_name', label: 'Consignee', before: 'ARGUS MIDDLE EAST W.L.L', after: 'GULF STAR TRADING LLC', unit: null };
const iban: ReplacementChange = { path: 'finance.iban', label: 'IBAN', before: 'QA58 DOHB 0000 1234 5678 90AB CDEF G', after: 'QA12 QNBA 0000 9999 8888 7777 6666 5', unit: null };
const total: ReplacementChange = { path: 'commercial.total_amount', label: 'Invoice total', before: '48,250.00', after: '45,100.00', unit: null };
const filler = (i: number): ReplacementChange => ({ path: `cargo.hs_codes`, label: 'HS codes', before: `7318.1${i}`, after: `7318.2${i}`, unit: null });
const many = (k: number) => [weight, packages, { ...weight, path: 'cargo.net_weight_kg', label: 'Net weight' }, { ...weight, path: 'cargo.volume_cbm', label: 'Measurement', unit: 'cbm' }, filler(1), filler(2)].slice(0, k);

function preview(over: Partial<ReplacementPreview> = {}): ReplacementPreview {
  return {
    proposalId: 'prop-1', shipmentId: 's-4448', docType: 'packing_list', partyName: 'Ningbo Hardware',
    targetDocumentId: 'doc-pl-v1', incomingDocumentId: 'doc-pl-new',
    changes: [weight], sensitive: false, resolves: ['fd-weight'], stillOpen: [], unchecked: [],
    ...over,
  };
}
const stillWrong = { findingId: 'fd-weight', line: 'still 27,240.00 kg against 27,800.00 kg', fieldPath: 'cargo.gross_weight_kg', value: '27,240.00 kg', agreed: '27,800.00 kg', others: 6 };

const card = (p: ReplacementPreview, c: { contact?: ContactRow | null; draft?: Draft | null } = {}) =>
  replacementCard({ shipmentId: 's-4448', reference: 'MRS-4448', preview: p, contact: c.contact === undefined ? contact : c.contact, draft: c.draft === undefined ? draft : c.draft, now });
const labels = (c: NewCard) => c.options.map((o) => o.label);
const hasAccept = (c: NewCard) => c.options.some((o) => o.kind === 'accept');

describe('replacement cards: the Accept card', () => {
  it('1 change that closes the problem: Accept · Open document · Not now', () => {
    const c = card(preview());
    expect(c.question).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware: gross weight is now 27,800.00 kg.\nAccepting it closes the problem.');
    expect(labels(c)).toEqual(['Accept', 'Open document', 'Not now']);
    expect(c.recommended).toBe('accept');
    expect(c.subjectKey).toBe('replace:prop-1');
    expect(c.evidence).toMatchObject({ proposal_id: 'prop-1', finding_ids: ['fd-weight'], document_ids: ['doc-pl-new', 'doc-pl-v1'] });
    expect(c.options.find((o) => o.id === 'open')?.href).toBe('/review/doc-pl-new');
    expect(validateCard(c)).toEqual([]);
  });

  it('2 changes: names both', () => {
    const c = card(preview({ changes: [weight, packages], resolves: ['fd-weight', 'fd-packages'] }));
    expect(c.question).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware: gross weight is now 27,800.00 kg and package count is now “462”.\nAccepting it closes 2 problems.');
    expect(hasAccept(c)).toBe(true);
    expect(validateCard(c)).toEqual([]);
  });

  it('a corrected money value may be accepted, but the amount is never shown (rule 6)', () => {
    const c = card(preview({ docType: 'commercial_invoice', changes: [total], resolves: ['fd-total'] }));
    expect(hasAccept(c)).toBe(true);
    expect(c.question).toContain('invoice total is changed');
    expect(c.question).not.toMatch(/45,100|48,250/);
    expect(validateCard(c)).toEqual([]);
  });

  it('a party name too long for the line is left out, never cut', () => {
    const c = card(preview({ partyName: 'Ningbo Hardware and Fasteners Import Export Manufacturing Company Limited of Zhejiang Province, Ningbo Branch Office' }));
    expect(c.question.startsWith('MRS-4448 · Corrected packing list: gross weight')).toBe(true);
    expect(validateCard(c)).toEqual([]);
  });
});

describe('replacement cards: no Accept', () => {
  it('more than 2 changes: Open document · Not now', () => {
    const c = card(preview({ changes: many(5) }));
    expect(c.question).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware changes 5 values.\nOpen it on the web to check them.');
    expect(labels(c)).toEqual(['Open document', 'Not now']);
    expect(validateCard(c)).toEqual([]);
  });

  it('a consignee change, even as the only change: named, value not shown', () => {
    const c = card(preview({ changes: [consignee], sensitive: true }));
    expect(c.question).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware changes the consignee.\nOpen it on the web to check it.');
    expect(c.question).not.toContain('GULF STAR');
    expect(labels(c)).toEqual(['Open document', 'Not now']);
    expect(validateCard(c)).toEqual([]);
  });

  it('a weight fix with a consignee change (the adversarial case): no Accept', () => {
    const c = card(preview({ changes: [weight, consignee], sensitive: true, resolves: ['fd-weight'] }));
    expect(c.question).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware changes 2 values, including the consignee.\nOpen it on the web to check them.');
    expect(hasAccept(c)).toBe(false);
    expect(validateCard(c)).toEqual([]);
  });

  it('changed bank details: no Accept and no IBAN in the text', () => {
    const c = card(preview({ docType: 'forwarder_invoice', changes: [iban], sensitive: true, resolves: [] }));
    expect(hasAccept(c)).toBe(false);
    expect(c.question).toContain('changes the IBAN');
    expect(c.question).not.toMatch(/QA\d\d/);
    expect(validateCard(c)).toEqual([]);
  });

  it('nothing changed and nothing still wrong: Open document · Not now', () => {
    const c = card(preview({ changes: [], resolves: [] }));
    expect(c.question).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware shows the same values as the current one.\nOpen it on the web to check it.');
    expect(labels(c)).toEqual(['Open document', 'Not now']);
    expect(validateCard(c)).toEqual([]);
  });

  it('a change that closes no problem: no Accept, no claim that it closes anything', () => {
    const c = card(preview({ changes: [packages], resolves: [] }));
    expect(hasAccept(c)).toBe(false);
    expect(c.question).not.toMatch(/closes/);
    expect(validateCard(c)).toEqual([]);
  });

  it('a problem the dry run cannot judge (v2 check off, a person\'s mark): no Accept and no "closes"', () => {
    const c = card(preview({ resolves: ['fd-weight'], unchecked: ['fd-v2'] }));
    expect(hasAccept(c)).toBe(false);
    expect(c.question).not.toMatch(/closes/);
    expect(c.evidence.finding_ids).toEqual(['fd-weight', 'fd-v2']);
    expect(validateCard(c)).toEqual([]);
  });
});

describe('replacement cards: still wrong (the follow-up)', () => {
  it('a reprint with the same wrong weight (0 changes): Check and send · I’ll call them · Open document', () => {
    const c = card(preview({ changes: [], resolves: [], stillOpen: [stillWrong] }));
    expect(c.question).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware still shows 27,240.00 kg, against 27,800.00 kg on the other 6 documents.\nDraft to the shipper is ready.');
    expect(labels(c)).toEqual(['Check and send', 'I’ll call them', 'Open document']);
    expect(c.recommended).toBe('send');
    expect(c.evidence.draft?.to).toBe('docs@ningbo-hardware.example');
    expect(c.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(validateCard(c)).toEqual([]);
  });

  it('1 change that is still wrong, no contact on file: Add contact · I’ll call them · Open document', () => {
    const c = card(preview({ resolves: [], stillOpen: [{ ...stillWrong, value: '27,340.00 kg', line: 'still 27,340.00 kg against 27,800.00 kg' }] }), { contact: null, draft: null });
    expect(c.question).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware still shows 27,340.00 kg, against 27,800.00 kg on the other 6 documents.\nNo contact for the shipper on this shipment.');
    expect(labels(c)).toEqual(['Add contact', 'I’ll call them', 'Open document']);
    expect(validateCard(c)).toEqual([]);
  });

  it('still wrong beats a problem it does close: no Accept while one remains', () => {
    const c = card(preview({ changes: [weight, packages], resolves: ['fd-weight'], stillOpen: [{ ...stillWrong, findingId: 'fd-packages', fieldPath: 'cargo.package_count', value: '462', agreed: '460', others: 6, line: 'still 462 against 460' }] }));
    expect(hasAccept(c)).toBe(false);
    expect(c.question).toContain('still shows 462, against 460 on the other 6 documents');
    expect(validateCard(c)).toEqual([]);
  });

  it('a money problem still open names the field, never the amount', () => {
    const c = card(preview({ docType: 'commercial_invoice', changes: [total], resolves: [], stillOpen: [{ findingId: 'fd-total', line: 'invoice total still differs from the other 2 documents', fieldPath: 'commercial.total_amount', value: null, agreed: null, others: 2 }] }));
    expect(c.question).toBe('MRS-4448 · Corrected commercial invoice from Ningbo Hardware: invoice total still differs from the other 2 documents.\nDraft to the shipper is ready.');
    expect(validateCard(c)).toEqual([]);
  });

  it('two problems still open: counted and named', () => {
    const c = card(preview({ changes: [], resolves: [], stillOpen: [stillWrong, { ...stillWrong, findingId: 'fd-p', fieldPath: 'cargo.package_count' }] }));
    expect(c.question.split('\n')[0]).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware still leaves 2 problems open: gross weight and package count.');
    expect(validateCard(c)).toEqual([]);
  });
});

describe('the >2 and sensitive cases never show Accept', () => {
  it('every combination of change count, sensitivity, problems closed and still open', () => {
    let accepted = 0;
    for (let k = 0; k <= 6; k++) {
      for (const sens of [false, true]) {
        for (const resolves of [[], ['fd-1']]) {
          for (const stillOpen of [[], [stillWrong]]) {
            for (const unchecked of [[], ['fd-u']]) {
              const changes = sens ? [consignee, ...many(Math.max(0, k - 1))] : many(k);
              const c = card(preview({ changes, sensitive: sens, resolves, stillOpen, unchecked }));
              expect(validateCard(c), c.question).toEqual([]);
              if (hasAccept(c)) {
                accepted++;
                expect(changes.length).toBeGreaterThanOrEqual(1);
                expect(changes.length).toBeLessThanOrEqual(ACCEPT_MAX_CHANGES);
                expect(sens).toBe(false);
                expect(resolves.length && !stillOpen.length && !unchecked.length).toBeTruthy();
              }
            }
          }
        }
      }
    }
    expect(accepted).toBe(2); // 1 and 2 changes, not sensitive, closing a problem, nothing else open
  });

  it('an accept option without its proposal fails validateCard', () => {
    const c = card(preview());
    expect(validateCard({ ...c, evidence: { ...c.evidence, proposal_id: undefined } })).toContain('an accept option needs the replacement proposal');
  });
});

describe('FIX-CORR2: the card names the company the documents print, never a contact', () => {
  it('MRS-4448: the spec\'s sentence, from the B/L and booking (alias to the canonical name)', async () => {
    const { resolvePartyName } = await import('@marsa/module-consistency');
    const f = (docType: 'booking_confirmation' | 'final_bill_of_lading', raw: string) => ({
      id: `f-${docType}`, documentId: `doc-${docType}`, docType, path: 'parties.shipper_name', raw, norm: null, confidence: 0.99, page: 1, bbox: null, verifications: {}, verificationDetail: {},
    });
    const partyName = resolvePartyName([f('booking_confirmation', 'NINGBO HARDWARE'), f('final_bill_of_lading', 'NINGBO HARDWARE')], 'shipper', ['doc-pl-new'],
      (p) => (p === 'NINGBO HARDWARE' ? 'Ningbo Hardware' : null));
    const c = card(preview({ partyName }), { contact: { ...contact, name: 'Ningbo Sample Hardware docs desk' } });
    expect(c.question.split('\n')[0]).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware: gross weight is now 27,800.00 kg.');
    expect(c.question).not.toContain('docs desk');
    expect(validateCard(c)).toEqual([]);
  });

  it('no printed name: the card names no one', async () => {
    const { resolvePartyName } = await import('@marsa/module-consistency');
    const c = card(preview({ partyName: resolvePartyName([], 'shipper', []) }));
    expect(c.question.startsWith('MRS-4448 · Corrected packing list: gross weight')).toBe(true);
  });
});

describe('FIX-CORR7: "matching the other N documents", only when it is exactly true', () => {
  it('MRS-4448: N from a real dry run equals the documents that carry the weight, and the spec\'s sentence comes out', async () => {
    const mc = await import('@marsa/module-consistency');
    const { normaliseValue, fieldTypeOf } = await import('@marsa/kernel');
    const others = ['booking_confirmation', 'commercial_invoice', 'shipping_instruction', 'cfs_cargo_receipt', 'final_bill_of_lading', 'certificate_of_origin'] as const;
    let seq = 0;
    const f = (docType: string, path: string, raw: string, documentId = `doc-${docType}`) => {
      const r = normaliseValue(fieldTypeOf(path)!, raw, { dateOrder: 'DMY' });
      return { id: `f${++seq}`, documentId, docType, path, raw, norm: r.ok ? r.value : null, confidence: 0.99, page: 1, bbox: null, verifications: {}, verificationDetail: {} } as never;
    };
    const snapshot = {
      shipmentId: 's-4448', deadlines: {}, requirements: [], disabledRules: new Set<string>(), now,
      documents: [...others.map((t) => ({ id: `doc-${t}`, docType: t, versionId: `v-${t}` })), { id: 'doc-pl-v1', docType: 'packing_list', versionId: 'v-pl' }],
      fields: [...others.map((t) => f(t, 'cargo.gross_weight_kg', '27,800.00 KGS')), f('packing_list', 'cargo.gross_weight_kg', '27,240.00 KGS', 'doc-pl-v1')],
    } as never;
    const rules = mc.loadRules(mc.RULES_DIR);
    const after = mc.afterReplacement(snapshot, 'packing_list', 'doc-pl-v1', [f('packing_list', 'cargo.gross_weight_kg', '27,800.00 KGS', 'doc-pl-new')]);
    const count = mc.agreementCount(after, rules, 'packing_list', 'doc-pl-v1', 'cargo.gross_weight_kg')!;
    expect(count.agreeing).toBe(others.length); // the record's own count, not a number typed into the test
    const c = card(preview({ changes: [{ ...weight, ...count }] }));
    expect(c.question).toBe(`MRS-4448 · Corrected packing list from Ningbo Hardware: gross weight is now 27,800.00 kg, matching the other ${count.agreeing} documents.\nAccepting it closes the problem.`);
    // with six agreeing documents, this is the spec's text (its two sentences on the card's two lines)
    expect(c.question.replace('\n', ' ')).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware: gross weight is now 27,800.00 kg, matching the other 6 documents. Accepting it closes the problem.');
    expect(validateCard(c)).toEqual([]);
  });

  it('no clause when it cannot be stated truthfully: none agree, not all agree, or two values with different counts', () => {
    expect(matchingCount([{ ...weight, agreeing: 0, carrying: 6 }])).toBeNull();
    expect(matchingCount([{ ...weight, agreeing: 5, carrying: 6 }])).toBeNull();
    expect(matchingCount([{ ...weight, agreeing: 6, carrying: 6 }, { ...packages, agreeing: 5, carrying: 5 }])).toBeNull();
    expect(matchingCount([{ ...weight }])).toBeNull(); // no rule covers it: no count
    expect(matchingCount([{ ...weight, agreeing: 6, carrying: 6 }, { ...packages, agreeing: 6, carrying: 6 }])).toBe(6);
    const c = card(preview({ changes: [{ ...weight, agreeing: 5, carrying: 6 }] }));
    expect(c.question).toBe('MRS-4448 · Corrected packing list from Ningbo Hardware: gross weight is now 27,800.00 kg.\nAccepting it closes the problem.');
  });

  it('too long: the party\'s name goes before the clause', () => {
    const long = 'Ningbo Hardware and Fasteners Import Export Manufacturing Company Limited, Zhejiang Branch';
    const c = card(preview({ partyName: long, changes: [{ ...weight, agreeing: 6, carrying: 6 }] }));
    expect(c.question.split('\n')[0]).toBe('MRS-4448 · Corrected packing list: gross weight is now 27,800.00 kg, matching the other 6 documents.');
    expect(validateCard(c)).toEqual([]);
  });
});
