import { DOC_ISSUER, DOC_TYPE_LABEL, findingFingerprint, type DocType } from '@marsa/kernel';
import type { Candidate, EvidenceItem, Outcome, Snapshot, SnapshotField } from '../reconcile/engine.ts';
import { containersOf, groupItems, legsOf, linesOf, numOf, textOf, type FieldRow } from './model.ts';
import { matchContainers, matchLines, samePlace, sameName, sumOf, withinTolerance, type PairingQuestion } from './match.ts';

/**
 * Consistency checks that compare like with like (extraction v2). They run only when the company's v2 switch is on, and only on
 * what is there: a document without lines, legs or container figures is simply not compared on them. Findings go through the same
 * delta as the rules (opened, resolved when the documents agree, never duplicated).
 */
export const V2_RULE_VERSION = '1';
/** Relative tolerance for weight totals and per-line weights (the R6 default). */
export const DEFAULT_WEIGHT_TOLERANCE = 0.005;

export interface V2Result { outcomes: Outcome[]; questions: Array<{ documentId: string; docType: DocType; items: PairingQuestion[] }> }
export type PairingDecisions = Record<number, number | null>;

const BL: DocType[] = ['final_bill_of_lading', 'draft_bill_of_lading'];
const CONTAINER_ATTR_LABEL = { packages: 'Packages', weight: 'Weights', volume: 'Measurements' } as const;
const label = (t: DocType) => DOC_TYPE_LABEL[t].toLowerCase();

export function evaluateV2(snap: Pick<Snapshot, 'documents' | 'fields'>, decisions: PairingDecisions = {}, tolerance = DEFAULT_WEIGHT_TOLERANCE): V2Result {
  const out: Outcome[] = [];
  const questions: V2Result['questions'] = [];
  const doc = (...types: DocType[]) => { for (const t of types) { const d = snap.documents.find((x) => x.docType === t); if (d) return d; } return undefined; };
  const rowsOf = (documentId: string): Array<FieldRow & { documentId: string }> => snap.fields.filter((f) => f.documentId === documentId).map((f) => ({ id: f.id, path: f.path, raw: f.raw, norm: f.norm as FieldRow['norm'], confidence: f.confidence, page: f.page, documentId: f.documentId }));
  const field = (documentId: string, path: string) => snap.fields.find((f) => f.documentId === documentId && f.path === path);
  const ev = (role: EvidenceItem['role'], documentId: string, docType: DocType, path: string, f?: SnapshotField): EvidenceItem => {
    const x = f ?? field(documentId, path);
    return { role, fieldId: x?.id ?? '', documentId, docType, path, raw: x?.raw ?? null, confidence: x?.confidence ?? 0, page: x?.page ?? null, bbox: x?.bbox ?? null };
  };
  const emit = (a: { rule: string; subject: string; severity?: Candidate['severity']; title: string; detail: string; path: string; subjectDoc: { id: string; docType: DocType }; evidence: EvidenceItem[]; values: Array<string | number | null> }) => {
    const c: Candidate = {
      ruleId: a.rule, ruleVersion: V2_RULE_VERSION, severity: a.severity ?? 'warning', subjectKey: a.subject,
      fingerprint: findingFingerprint({ ruleId: a.rule, fieldPaths: [a.path], values: a.values, subject: `${a.subject}:${a.subjectDoc.docType}` }),
      fieldPath: a.path, subjectDocumentId: a.subjectDoc.id, title: a.title, detail: a.detail, ownerPartyRole: DOC_ISSUER[a.subjectDoc.docType] ?? 'forwarder',
      ownerContactRole: 'docs', deadlineAt: null, deadlineBasis: null, costQar: null, evidence: a.evidence, minConfidence: Math.min(...a.evidence.map((e) => e.confidence), 1),
    };
    out.push({ ruleId: a.rule, subjectKey: a.subject, status: 'finding', candidate: c });
  };
  const ok = (rule: string, subject: string) => out.push({ ruleId: rule, subjectKey: subject, status: 'satisfied' });
  const num = (n: number) => String(Math.round(n * 1000) / 1000);

  // ── totals: lines add up to the document's own total ──
  for (const [type, group] of [['commercial_invoice', 'commercial.lines'], ['packing_list', 'packing.lines']] as const) {
    const d = doc(type);
    if (!d) continue;
    const rows = rowsOf(d.id);
    const lines = linesOf(rows, group);
    if (!lines.length) continue;
    const w = sumOf(lines.map((l) => l.grossKg)), total = numOf(rows.find((r) => r.path === 'cargo.gross_weight_kg'));
    if (w.complete && total != null) {
      const subject = `${type}:lines_gross_weight`;
      if (withinTolerance(w.sum, total, tolerance)) ok('V2.totals.weight', subject);
      else emit({ rule: 'V2.totals.weight', subject, title: `Line weights do not add up to the total on the ${label(type)}`, detail: `The lines on the ${label(type)} add up to ${num(w.sum)} kg; the total on the same document is ${num(total)} kg.`, path: 'cargo.gross_weight_kg', subjectDoc: d, evidence: [ev('subject', d.id, type, 'cargo.gross_weight_kg')], values: [num(w.sum), num(total)] });
    }
    if (type === 'packing_list') {
      const p = sumOf(lines.map((l) => l.packages)), pt = numOf(rows.find((r) => r.path === 'cargo.package_count'));
      if (p.complete && pt != null) {
        const subject = 'packing_list:lines_packages';
        if (p.sum === pt) ok('V2.totals.packages', subject);
        else emit({ rule: 'V2.totals.packages', subject, title: 'Package counts on the packing list lines do not add up', detail: `The lines add up to ${p.sum} packages; the total on the packing list is ${pt}.`, path: 'cargo.package_count', subjectDoc: d, evidence: [ev('subject', d.id, type, 'cargo.package_count')], values: [p.sum, pt] });
      }
    } else {
      const a = sumOf(lines.map((l) => l.amount)), at = numOf(rows.find((r) => r.path === 'commercial.total_amount'));
      if (a.complete && at != null) {
        const subject = 'commercial_invoice:lines_amount';
        if (withinTolerance(a.sum, at, 0.001)) ok('V2.totals.amount', subject);
        else emit({ rule: 'V2.totals.amount', subject, title: 'Invoice lines do not add up to the invoice total', detail: `The line amounts add up to ${num(a.sum)}; the invoice total is ${num(at)}.`, path: 'commercial.total_amount', subjectDoc: d, evidence: [ev('subject', d.id, type, 'commercial.total_amount')], values: [num(a.sum), num(at)] });
      }
    }
  }

  // ── containers add up to the document's own printed total (never to a total nobody printed) ──
  for (const d of snap.documents) {
    const rows = rowsOf(d.id);
    const cs = containersOf(rows);
    if (cs.length < 2) continue;
    for (const [attr, total, pick, unit, rel, noun] of [
      ['weight', 'cargo.gross_weight_kg', (c: (typeof cs)[number]) => c.weightKg, ' kg', tolerance, 'Container weights'],
      ['packages', 'cargo.package_count', (c: (typeof cs)[number]) => c.packages, '', 0, 'Container package counts'],
      ['volume', 'cargo.volume_cbm', (c: (typeof cs)[number]) => c.volumeCbm, ' cbm', tolerance, 'Container measurements'],
    ] as const) {
      const s = sumOf(cs.map(pick)), t = numOf(rows.find((r) => r.path === total));
      if (!s.complete || t == null) continue;
      // The same printed total already reported as not matching the lines: one problem, said once.
      if (out.some((o) => o.status === 'finding' && o.candidate.fieldPath === total && o.candidate.subjectDocumentId === d.id)) continue;
      const subject = `${d.docType}:containers_${attr}`;
      if (rel ? withinTolerance(s.sum, t, rel) : s.sum === t) { ok(`V2.totals.container_${attr}`, subject); continue; }
      emit({ rule: `V2.totals.container_${attr}`, subject, title: `${noun} do not add up to the total on the ${label(d.docType)}`, detail: `The ${cs.length} containers on the ${label(d.docType)} add up to ${num(s.sum)}${unit}; the total on the same document is ${num(t)}${unit}.`, path: total, subjectDoc: d, evidence: [ev('subject', d.id, d.docType, total)], values: [num(s.sum), num(t)] });
    }
  }

  // ── invoice lines against packing-list lines ──
  const inv = doc('commercial_invoice'), pl = doc('packing_list');
  if (inv && pl) {
    const il = linesOf(rowsOf(inv.id), 'commercial.lines'), pls = linesOf(rowsOf(pl.id), 'packing.lines');
    if (il.length && pls.length) {
      const m = matchLines(il, pls, decisions);
      if (m.questions.length) questions.push({ documentId: pl.id, docType: 'packing_list', items: m.questions });
      for (const { inv: i, pl: p } of m.pairs) {
        const tag = i.lineNo ?? i.index + 1;
        const base = `line:${i.index}`;
        const rows = (d: string, line: { fields: Record<string, FieldRow> }, sub: string) => ev('subject', d, d === pl.id ? 'packing_list' : 'commercial_invoice', '', line.fields[sub] as SnapshotField | undefined);
        const compare = (attr: string, a: number | null, b: number | null, sub: string, unit: string, rel = 0) => {
          if (a == null || b == null) return;
          const subject = `${base}:${attr}`;
          if (rel ? withinTolerance(a, b, rel) : a === b) { ok('V2.line.' + attr, subject); return; }
          emit({ rule: `V2.line.${attr}`, subject, title: `Invoice line ${tag}: ${attr === 'qty' ? 'quantity' : 'weight'} differs from the packing list`, detail: `Invoice line ${tag} shows ${num(a)}${unit}; the matching packing list line shows ${num(b)}${unit}.`, path: `packing.lines[${p.index}].${sub}`, subjectDoc: pl,
            evidence: [{ ...rows(pl.id, p, sub), path: `packing.lines[${p.index}].${sub}`, raw: p.fields[sub]?.raw ?? null }, { ...rows(inv.id, i, sub === 'quantity' ? 'quantity' : 'gross_weight_kg'), role: 'reference', path: `commercial.lines[${i.index}].${sub}`, raw: i.fields[sub === 'quantity' ? 'quantity' : 'gross_weight_kg']?.raw ?? null }], values: [a, b] });
        };
        compare('qty', i.qty, p.qty, 'quantity', '');
        compare('weight', i.grossKg, p.grossKg, 'gross_weight_kg', ' kg', tolerance);
        if (i.hs && p.hs) {
          const subject = `${base}:hs`;
          if (i.hs === p.hs) ok('V2.line.hs', subject);
          else emit({ rule: 'V2.line.hs', subject, title: `Invoice line ${tag}: HS code differs from the packing list`, detail: `Invoice line ${tag} has HS code ${i.fields.hs_code?.raw}; the matching packing list line has ${p.fields.hs_code?.raw}.`, path: `packing.lines[${p.index}].hs_code`, subjectDoc: pl, evidence: [{ ...ev('subject', pl.id, 'packing_list', ''), path: `packing.lines[${p.index}].hs_code`, raw: p.fields.hs_code?.raw ?? null, fieldId: p.fields.hs_code?.id ?? '' }, { ...ev('reference', inv.id, 'commercial_invoice', ''), path: `commercial.lines[${i.index}].hs_code`, raw: i.fields.hs_code?.raw ?? null, fieldId: i.fields.hs_code?.id ?? '' }], values: [i.hs, p.hs] });
        }
      }
    }
  }

  // ── containers: per-container figures, and numbers that are one character apart ──
  const bl = doc(...BL);
  if (bl) {
    const ref = containersOf(rowsOf(bl.id));
    for (const type of ['packing_list', 'arrival_notice', 'sea_waybill', 'dg_declaration'] as const) {
      const d = doc(type);
      if (!d || !ref.length) continue;
      const other = containersOf(rowsOf(d.id));
      if (!other.length) continue;
      const m = matchContainers(ref, other);
      for (const { a, b } of m.near) {
        const subject = `${type}:near:${a.number}`;
        emit({ rule: 'V2.container.near', subject, title: `Container number on the ${label(type)} is one character off the bill of lading`, detail: `The ${label(bl.docType)} lists ${a.number}; the ${label(type)} lists ${b.number}. They look like the same container.`, path: 'cargo.containers', subjectDoc: d, evidence: [ev('subject', d.id, type, 'cargo.containers'), ev('reference', bl.id, bl.docType, 'cargo.containers')], values: [a.number, b.number] });
      }
      for (const { a, b } of m.both) {
        for (const [attr, x, y, unit, rel] of [['packages', a.packages, b.packages, '', 0], ['weight', a.weightKg, b.weightKg, ' kg', tolerance], ['volume', a.volumeCbm, b.volumeCbm, ' cbm', tolerance]] as const) {
          if (x == null || y == null) continue;
          const subject = `${type}:${a.number}:${attr}`;
          if (rel ? withinTolerance(y, x, rel) : x === y) { ok(`V2.container.${attr}`, subject); continue; }
          emit({ rule: `V2.container.${attr}`, subject, title: `${CONTAINER_ATTR_LABEL[attr]} in container ${a.number} differ between the ${label(bl.docType)} and the ${label(type)}`, detail: `${a.number}: ${num(x)}${unit} on the ${label(bl.docType)}, ${num(y)}${unit} on the ${label(type)}.`, path: 'cargo.containers', subjectDoc: d, evidence: [ev('subject', d.id, type, 'cargo.containers'), ev('reference', bl.id, bl.docType, 'cargo.containers')], values: [num(x), num(y)] });
        }
      }
    }
  }

  // ── legs: the B/L's vessel is one of the booking's legs; the arrival notice matches the final leg into the discharge port ──
  const booking = doc('booking_confirmation');
  const legsDoc = booking ?? bl;
  if (booking && bl) {
    const bookLegs = legsOf(rowsOf(booking.id)), blLegs = legsOf(rowsOf(bl.id));
    for (const l of blLegs) {
      const match = bookLegs.find((b) => sameName(b.vessel, l.vessel) === true) ?? null;
      if (!l.vessel || !bookLegs.some((b) => b.vessel)) continue;
      const subject = `bl:vessel:${l.sequence}`;
      if (match && (!l.voyage || !match.voyage || l.voyage === match.voyage)) { ok('V2.leg.vessel', subject); continue; }
      emit({ rule: 'V2.leg.vessel', subject, title: match ? 'Voyage on the bill of lading differs from the booking' : 'Vessel on the bill of lading is not on the booking', severity: 'blocking',
        detail: match ? `${l.vessel}: voyage ${l.voyage} on the ${label(bl.docType)}, ${match.voyage} on the booking confirmation.` : `The ${label(bl.docType)} names ${l.vessel}${l.voyage ? ` ${l.voyage}` : ''}; the booking confirmation's legs are ${bookLegs.map((b) => `${b.vessel ?? '?'}${b.voyage ? ` ${b.voyage}` : ''}`).join(', ')}.`,
        path: 'routing.vessel', subjectDoc: bl, evidence: [ev('subject', bl.id, bl.docType, 'routing.vessel'), ev('reference', booking.id, 'booking_confirmation', 'routing.legs')], values: [l.vessel, l.voyage, match?.voyage ?? null] });
    }
  }
  const an = doc('arrival_notice');
  if (an && legsDoc) {
    const finalLeg = legsOf(rowsOf(legsDoc.id)).filter((l) => l.dischargePort || l.vessel).at(-1);
    const a = legsOf(rowsOf(an.id)).at(-1);
    if (finalLeg && a) {
      const subject = 'arrival_notice:final_leg';
      const port = samePlace(a.dischargePort, finalLeg.dischargePort), vessel = sameName(a.vessel, finalLeg.vessel);
      // A different vessel, or a different port, is a real discrepancy. The SAME vessel with a new voyage number is what happens at the end of a rotation: it is not a transshipment and not a
      // reason to hold the file, so it is shown as a warning only.
      const hard = port === false || vessel === false, voyageOnly = !hard && !!a.voyage && !!finalLeg.voyage && a.voyage !== finalLeg.voyage;
      if (!hard && !voyageOnly) ok('V2.leg.arrival', subject);
      else emit({ rule: 'V2.leg.arrival', subject, severity: hard ? 'blocking' : 'warning', title: hard ? 'Arrival notice does not match the final leg of the journey' : 'The voyage number on the arrival notice is new: the same vessel, a different voyage',
        detail: `The arrival notice shows ${a.vessel ?? '?'}${a.voyage ? ` ${a.voyage}` : ''} into ${a.dischargePort ?? '?'}; the final leg on the ${label(legsDoc.docType)} is ${finalLeg.vessel ?? '?'}${finalLeg.voyage ? ` ${finalLeg.voyage}` : ''} into ${finalLeg.dischargePort ?? '?'}.`,
        path: 'routing.vessel', subjectDoc: an, evidence: [ev('subject', an.id, 'arrival_notice', 'routing.vessel'), ev('reference', legsDoc.id, legsDoc.docType, 'routing.legs')], values: [a.vessel, a.voyage, a.dischargePort, finalLeg.vessel, finalLeg.voyage, finalLeg.dischargePort] });
    }
  }
  // ── a port of transshipment is not the port of discharge: if the two are the same, one of them is wrong ──
  for (const d of [bl, booking].filter((x): x is NonNullable<typeof x> => !!x)) {
    const rows = rowsOf(d.id);
    const hubs = (textOf(rows.find((r) => r.path === 'routing.port_of_transshipment')) ?? '').split(/[;\n]+/).map((x) => x.trim()).filter(Boolean);
    const pod = textOf(rows.find((r) => r.path === 'routing.pod')) ?? (legsOf(rows).at(-1)?.dischargePort ?? null);
    for (const hub of hubs) {
      const subject = `${d.docType}:hub:${hub.toUpperCase()}`;
      if (samePlace(hub, pod) === true) {
        emit({ rule: 'V2.leg.hub', subject, title: `The port of transshipment on the ${label(d.docType)} is the same as the port of discharge`, detail: `The ${label(d.docType)} names ${hub} as the port of transshipment and ${pod} as the port of discharge. Cargo is not transshipped at its own destination: check which of the two is wrong.`,
          path: 'routing.port_of_transshipment', subjectDoc: d, evidence: [ev('subject', d.id, d.docType, 'routing.port_of_transshipment'), ev('reference', d.id, d.docType, 'routing.pod')], values: [hub, pod] });
      } else ok('V2.leg.hub', subject);
    }
  }
  // ── air waybill: pieces against the packages on the other documents; chargeable weight is never below gross ──
  const awb = doc('air_waybill');
  if (awb) {
    const rows = rowsOf(awb.id);
    const pieces = numOf(rows.find((r) => r.path === 'cargo.pieces'));
    const gross = numOf(rows.find((r) => r.path === 'cargo.gross_weight_kg')), chargeable = numOf(rows.find((r) => r.path === 'cargo.chargeable_weight_kg'));
    if (gross != null && chargeable != null) {
      const subject = 'air_waybill:chargeable_weight';
      if (chargeable + 1e-9 >= gross * (1 - tolerance)) ok('V2.air.chargeable', subject);
      else emit({ rule: 'V2.air.chargeable', subject, severity: 'blocking', title: 'Chargeable weight on the air waybill is below the gross weight',
        detail: `The air waybill shows a chargeable weight of ${num(chargeable)} kg and a gross weight of ${num(gross)} kg. The chargeable weight is the greater of the gross and the volumetric weight, so it cannot be lower than the gross weight.`,
        path: 'cargo.chargeable_weight_kg', subjectDoc: awb, evidence: [ev('subject', awb.id, 'air_waybill', 'cargo.chargeable_weight_kg'), ev('reference', awb.id, 'air_waybill', 'cargo.gross_weight_kg')], values: [chargeable, gross] });
    }
    if (pieces != null) {
      for (const type of ['packing_list', 'commercial_invoice', 'cmr'] as const) {
        const d = doc(type);
        const other = d ? numOf(rowsOf(d.id).find((r) => r.path === 'cargo.package_count')) : null;
        if (!d || other == null) continue;
        const subject = `air_waybill:pieces_vs_${type}`;
        if (pieces === other) ok('V2.air.pieces', subject);
        else emit({ rule: 'V2.air.pieces', subject, severity: 'blocking', title: `Pieces on the air waybill differ from the packages on the ${label(type)}`,
          detail: `The air waybill shows ${pieces} pieces; the ${label(type)} shows ${other} packages.`, path: 'cargo.pieces', subjectDoc: awb,
          evidence: [ev('subject', awb.id, 'air_waybill', 'cargo.pieces'), ev('reference', d.id, type, 'cargo.package_count')], values: [pieces, other] });
      }
    }
  }

  // ── dangerous goods declaration: each item is written in the standard form (a UN number, a packing group of I, II or III, a class of 1 to 9) ──
  const dg = doc('dg_declaration');
  if (dg) {
    const items = groupItems(rowsOf(dg.id), 'dg.items');
    for (const { index, f } of items) {
      const un = textOf(f.un_number)?.toUpperCase().replace(/\s/g, '') ?? null;
      const pg = textOf(f.packing_group)?.toUpperCase().replace(/^PG\.?\s*/, '') ?? null;
      const cls = textOf(f.class);
      const checks: Array<[string, string, boolean | null, string, FieldRow | undefined]> = [
        ['un', 'UN number', un == null ? null : /^(UN)?\d{4}$/.test(un), `UN number "${un}" is not in the form UN followed by four digits.`, f.un_number],
        ['pg', 'Packing group', pg == null ? null : /^(I|II|III)$/.test(pg), `Packing group "${pg}" is not I, II or III.`, f.packing_group],
        ['class', 'Class', cls == null ? null : /^[1-9](\.[1-6][A-Z]?)?(\s*\(.*\))?$/.test(cls.trim()), `Class "${cls}" is not a hazard class from 1 to 9 (with a division such as 2.1 where it applies).`, f.class],
      ];
      for (const [k, name, valid, why, row] of checks) {
        if (valid == null) continue;
        const subject = `dg_declaration:item${index}:${k}`;
        if (valid) { ok('V2.dg.format', subject); continue; }
        emit({ rule: 'V2.dg.format', subject, severity: 'blocking', title: `${name} on dangerous goods item ${index + 1} is not in the standard form`, detail: `${why} Check the declaration against the shipper's paperwork.`,
          path: `dg.items[${index}].${k === 'un' ? 'un_number' : k === 'pg' ? 'packing_group' : 'class'}`, subjectDoc: dg, evidence: [ev('subject', dg.id, 'dg_declaration', '', row as SnapshotField | undefined)], values: [row?.raw ?? null] });
      }
    }
  }
  return { outcomes: out, questions };
}
