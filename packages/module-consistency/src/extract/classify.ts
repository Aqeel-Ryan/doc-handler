import { DOC_FAMILIES, DOC_FIELDS, DOC_TYPES, DocType as DocTypeZ, familyOf, type DocFamily, type DocType, type LayoutDoc, type LlmProvider } from '@marsa/kernel';

/**
 * Cheap heuristic classifier: title phrases in the top of page 1. A title must be the whole
 * leading segment of a phrase ("CARGO ARRIVAL NOTICE", "CERTIFICATE OF ORIGIN (NON-PREFERENTIAL)"),
 * so body text such as "Delivery order fee" or "Documents required: ... bill of lading" never
 * classifies a document. Ordered most specific first.
 */
const TITLES: Array<[RegExp, DocType]> = [
  [/^(?:\w+ ){0,2}BOOKING CONFIRMATION$/, 'booking_confirmation'],
  [/^COMMERCIAL INVOICE$/, 'commercial_invoice'],
  [/^PACKING LIST$/, 'packing_list'],
  [/^CERTIFICATE OF ORIGIN$/, 'certificate_of_origin'],
  [/^(?:CFS )?CARGO RECEIPT$/, 'cfs_cargo_receipt'],
  [/^(?:VERIFIED GROSS MASS|VGM)(?: DECLARATION)?$/, 'vgm_declaration'],
  [/^(?:CARGO )?ARRIVAL NOTICE$/, 'arrival_notice'],
  [/^DELIVERY ORDER$/, 'delivery_order'],
  [/^(?:(?:IMPORT|EXPORT) )?CUSTOMS DECLARATION(?: DATA SHEET)?$|^(?:IMPORT|EXPORT) DECLARATION$|^BILL OF ENTRY$/, 'customs_declaration'],
  [/^PROOF OF DELIVERY$/, 'proof_of_delivery'],
  [/^QUOTATION$/, 'quotation'],
  [/^(?:INTERNATIONAL )?CONSIGNMENT NOTE(?: \(?CMR\)?)?$|^CMR(?: CONSIGNMENT NOTE)?$|^INTERNATIONAL (?:ROAD )?WAYBILL$/, 'cmr'],
  [/^(?:MASTER |HOUSE )?AIR WAYBILL$|^AIRWAYBILL$|^AWB$/, 'air_waybill'],
  [/^(?:SEA|OCEAN) WAYBILL$|^SEAWAYBILL$/, 'sea_waybill'],
  [/^(?:(?:MULTIMODAL )?DANGEROUS GOODS|DG)(?: DECLARATION| NOTE| FORM)$|^SHIPPER['’]?S DECLARATION FOR DANGEROUS GOODS$/, 'dg_declaration'],
  [/^PHYTOSANITARY CERTIFICATE$/, 'phytosanitary_certificate'],
  [/^(?:SABER )?SHIPMENT CERTIFICATE(?: OF CONFORMITY)?(?: \(?SHIPMENT\)?)?$|^SABER SHIPMENT CERTIFICATE$/, 'saber_shipment_certificate'],
  [/^(?:SABER )?PRODUCT CERTIFICATE(?: OF CONFORMITY)?$|^PCOC$/, 'saber_product_certificate'],
  [/^(?:VETERINARY |ANIMAL |EXPORT )?HEALTH CERTIFICATE$|^SANITARY CERTIFICATE$/, 'health_certificate'],
  // A shipper's letter of instruction (SLI) is the shipper's shipping instruction to the forwarder: read it as one.
  [/^SHIPPING INSTRUCTIONS?$|^(?:SHIPPER['’]?S )?LETTER OF INSTRUCTIONS?$|^SLI$/, 'shipping_instruction'],
  [/^(?:DRAFT ?)?BILLS? ?OF ?LA(?:N)?DING$/, 'final_bill_of_lading'], // family only; draft vs final from billOfLadingCues
  // What a supplier bills us: the title says whose invoice it is. A plain "INVOICE" stays the forwarder's.
  [/^(?:(?:(?:OCEAN|SEA|AIR)\s*)?FREIGHT|CARRIER|TERMINAL(?:\s*HANDLING)?|HAULAGE|HAULIER|TRUCKING|TRANSPORT|WAREHOUS(?:E|ING)|STORAGE|SHIPPING\s*LINE|AGENCY|PORT)(?:\s*(?:SERVICES?|CHARGES?))?\s*(?:TAX\s*)?INVOICE$|^SUPPLIER\s*INVOICE$|^DEBIT\s*NOTE$/, 'supplier_invoice'],
  [/^(?:TAX )?INVOICE$/, 'forwarder_invoice'],
];

/** Types recognised as a title but not read by MARSA. None now: the dangerous goods declaration became a supported type in Phase 3. */
const KNOWN_UNSUPPORTED = /^(?!)$/;

export interface Classification {
  docType: DocType | null;
  confidence: number;
  source: 'heuristic';
  evidence: string[];
  /** Set when the title fixes the family but the cues do not decide the member. */
  family?: DocFamily;
}

/**
 * Merges blocks on one line into phrases when the horizontal gap is word spacing, not a column
 * gap (monospaced printouts emit one text item per word). `caps` records whether the phrase was
 * printed in capitals — titles nearly always are; table rows ("Customs declaration") are not.
 */
export function phrases(layout: LayoutDoc, maxY = 0.3): Array<{ text: string; caps: boolean }> {
  const page = layout.pages[0];
  if (!page) return [];
  const out: string[] = [];
  const lines = new Map<number, typeof page.blocks>();
  for (const b of page.blocks.filter((x) => x.bbox.y0 < maxY)) (lines.get(b.line) ?? lines.set(b.line, []).get(b.line)!).push(b);
  for (const [, bs] of lines) {
    bs.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    let cur = '';
    let lastX1 = -1;
    for (const b of bs) {
      if (cur && b.bbox.x0 - lastX1 < 0.015) cur += ' ' + b.text;
      else {
        if (cur) out.push(cur);
        cur = b.text;
      }
      lastX1 = b.bbox.x1;
    }
    if (cur) out.push(cur);
  }
  const seen = new Set<string>();
  return out
    .map((t) => t.replace(/\s+/g, ' ').trim())
    .filter((t) => !seen.has(t) && !!seen.add(t))
    .map((t) => ({ text: t.toUpperCase(), caps: t === t.toUpperCase() }));
}

function leadingSegment(t: string): string {
  return (t.split(/\s*[—–·|:(]\s*|\s+-\s+/)[0] ?? '').trim();
}

export function classifyHeuristic(layout: LayoutDoc): Classification {
  if (!layout.pages[0]) return { docType: null, confidence: 0, source: 'heuristic', evidence: ['no pages'] };
  const segs = phrases(layout).map((p) => ({ phrase: p.text, caps: p.caps, seg: leadingSegment(p.text) }));

  const unsupported = segs.find((s) => KNOWN_UNSUPPORTED.test(s.seg));
  if (unsupported) return { docType: null, confidence: 0.95, source: 'heuristic', evidence: [`recognised unsupported type: ${unsupported.phrase}`] };

  let hits = new Map<DocType, string[]>();
  const capsHits = new Map<DocType, string[]>();
  for (const { phrase, seg, caps } of segs) {
    for (const [re, type] of TITLES) {
      if (re.test(seg)) {
        (hits.get(type) ?? hits.set(type, []).get(type)!).push(phrase);
        if (caps) (capsHits.get(type) ?? capsHits.set(type, []).get(type)!).push(phrase);
        break;
      }
    }
  }
  // Several candidates: keep the ones printed in capitals, if that settles it.
  if (hits.size > 1 && capsHits.size === 1) hits = capsHits;
  if (hits.size === 0) return { docType: null, confidence: 0, source: 'heuristic', evidence: [] };

  if (hits.has('final_bill_of_lading') && hits.size === 1) {
    const bl = billOfLadingCues(layout);
    const evidence = [...hits.get('final_bill_of_lading')!, ...bl.draftCues, ...bl.finalCues];
    return bl.subtype
      ? { docType: bl.subtype, confidence: 0.95, source: 'heuristic', evidence }
      : { docType: null, confidence: 0.95, source: 'heuristic', evidence, family: 'bill_of_lading' };
  }
  if (hits.size === 1) {
    const [type, ev] = [...hits.entries()][0]!;
    return { docType: type, confidence: 0.95, source: 'heuristic', evidence: ev };
  }
  return { docType: null, confidence: 0.4, source: 'heuristic', evidence: [...hits.keys()] };
}

/** The types the model is asked to choose between. The SABER certificates are recognised by their title (heuristic) or set by a person: adding them here would change every recorded classify call. */
export const CLASSIFIABLE: readonly DocType[] = DOC_TYPES.filter((t) => t !== 'saber_shipment_certificate' && t !== 'saber_product_certificate');
export const CLASSIFY_THRESHOLD = 0.8; // SPEC §5.2

export function llmConfidenceToScore(c: 'certain' | 'likely' | 'unsure'): number {
  return c === 'certain' ? 0.9 : c === 'likely' ? 0.7 : 0.3;
}

// ───────────────────────── bill of lading: family, then draft vs final ─────────────────────────

/** Title of the B/L family, tolerant of OCR dropping spaces and of the common "LANDING" misprint. */
const BL_TITLE = /^(?:(?:DRAFT|MULTIMODAL TRANSPORT|COMBINED TRANSPORT|OCEAN|HOUSE|MASTER)\s*)?BILLS?\s*OF\s*LA(?:N)?DING$|^B\/L$|^BL$/;
const BL_MENTION = /BILLS?OFLA(?:N)?DING|\bB\/L\s*(?:NO|NUMBER)\b/;
/** Form labels a B/L carries; an invoice or packing list carries a few of these, a B/L most of them. */
const BL_LABELS: Array<[string, RegExp]> = [
  ['B/L number label', /\bB\/?L\s*(?:NO|NUMBER)\b|BILL OF LADING NO/],
  ['shipper', /\bSHIPPER\b/],
  ['consignee', /\bCONSIGNEE\b/],
  ['notify party', /NOTIFY\s*PART/],
  ['port of loading', /PORT\s*OF\s*LOADING/],
  ['port of discharge', /PORT\s*OF\s*DISCHARGE/],
  ['vessel', /\bVESSEL\b/],
  ['place of receipt', /PLACE\s*OF\s*RECEIPT/],
  ['freight terms', /FREIGHT\s*(?:PAYABLE|COLLECT|PREPAID)/],
  ['originals', /ORIGINAL/],
];
const OTHER_TITLE = /^(?:COMMERCIAL |TAX )?INVOICE$|^PACKING LIST$|^(?:\w+ ){0,2}BOOKING CONFIRMATION$|^(?:CARGO )?ARRIVAL NOTICE$|^DELIVERY ORDER$|^SHIPPING INSTRUCTIONS?$|^(?:SHIPPER['’]?S )?LETTER OF INSTRUCTIONS?$/;

const DATE = /(?<!\d)\d{1,2}[./\- ](?:\d{1,2}|[A-Z]{3,9})[./\- ]\d{2,4}(?!\d)|\b[A-Z]{3}\.?\s?\d{1,2}[.,]\s?\d{4}(?!\d)|(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)|(?<!\d)\d{1,2}\s*[–-]\s*[A-Z]+\s*[–-]\s*\d{4}(?!\d)/;

export interface BillOfLadingCues {
  /** 0.95 printed B/L title; 0.85 B/L mentioned plus most B/L form labels and no other title; else 0. */
  familyConfidence: number;
  familyCues: string[];
  subtype: 'draft_bill_of_lading' | 'final_bill_of_lading' | null;
  subtypeConfidence: number;
  draftCues: string[];
  finalCues: string[];
}

/**
 * Two-step B/L classification (DECISIONS.md D-25). Family from the title or the B/L form itself;
 * draft vs final only from markings a person would also look at:
 *   draft: a DRAFT marking (strong), NON-NEGOTIABLE (weak; copies of a final carry it too)
 *   final: signed as carrier or agent, a shipped-on-board date, the number of originals issued,
 *          a telex release or surrender
 * A DRAFT marking decides on its own: a draft is a proof of the final and carries the same printed
 * on-board date, carrier clause and surrender wording, so final cues on a draft are expected.
 * Without it, two or more final cues decide final. Anything else (NON-NEGOTIABLE only, a single
 * final cue, nothing) stays undecided at 0.5.
 */
export function billOfLadingCues(layout: LayoutDoc): BillOfLadingCues {
  const page = layout.pages[0];
  const lines = new Map<number, string[]>();
  for (const p of layout.pages) for (const b of p.blocks) (lines.get(p.page * 10_000 + b.line) ?? lines.set(p.page * 10_000 + b.line, []).get(p.page * 10_000 + b.line)!).push(b.text);
  const lineTexts = [...lines.values()].map((ts) => ts.join(' ').toUpperCase());
  const all = lineTexts.join('\n');
  const compact = all.replace(/\s+/g, '');

  const familyCues: string[] = [];
  const titles = page ? phrases(layout).map((p) => leadingSegment(p.text)) : [];
  const title = titles.find((t) => BL_TITLE.test(t) || BL_TITLE.test(t.replace(/\s+/g, ' ')) || /^(?:DRAFT)?BILLS?OFLA(?:N)?DING$/.test(t.replace(/\s+/g, '')));
  const labels = BL_LABELS.filter(([, re]) => re.test(all)).map(([name]) => name);
  const otherTitle = titles.find((t) => OTHER_TITLE.test(t));
  let familyConfidence = 0;
  if (title) {
    familyConfidence = 0.95;
    familyCues.push(`title "${title}"`);
  } else if (BL_MENTION.test(compact) && labels.length >= 6 && !otherTitle) {
    familyConfidence = 0.85;
    familyCues.push(`mentions "${compact.match(BL_MENTION)![0]}"`);
  }
  if (familyConfidence) familyCues.push(`${labels.length} B/L form labels: ${labels.join(', ')}`);
  if (otherTitle) familyCues.push(`other title "${otherTitle}"`);

  const draftCues: string[] = [];
  const finalCues: string[] = [];
  const hasDraft = /\bDRAFT\b/.test(all.replace(/BANK\s+DRAFT|DRAFT\s+SURVEY/g, ''));
  if (hasDraft) draftCues.push('DRAFT marking');
  if (/NON[-\s]?NEGOTIABLE/.test(all)) draftCues.push('NON-NEGOTIABLE marking');
  const signed = all.match(/AS\s+AGENTS?\s+(?:FOR|OF)\b[^\n]*|AS\s+(?:THE\s+)?CARRIER\b|(?:FOR\s+AND\s+)?ON\s+BEHALF\s+OF\b[^\n]*|SIGNED\s+(?:FOR|AS|BY)\s+(?:THE\s+)?(?:CARRIER|MASTER|AGENT)[^\n]*/);
  if (signed) finalCues.push(`signed: "${signed[0].slice(0, 60).trim()}"`);
  const onBoard = lineTexts.findIndex((l) => /(?:SHIPPED|LADEN)?\s*[OC0]N\s*BOARD/.test(l));
  if (onBoard >= 0) {
    const near = [lineTexts[onBoard]!, lineTexts[onBoard + 1] ?? ''].join(' ');
    const d = near.match(DATE);
    if (d) finalCues.push(`on-board date ${d[0]}`);
  }
  const originals = all.match(/(?:NO\.?|NUMBER)\s*OF\s*ORIGINAL[^\n]{0,40}|\b(?:ONE|TWO|THREE)\s*\/\s*[123]\b|\(\s*[123]\s*\)\s*(?:ONE|TWO|THREE)\b|\b[123]\s*\/\s*[123]\s*ORIGINALS?\b/);
  if (originals && /\b(?:ONE|TWO|THREE|[123])\b/.test(originals[0])) finalCues.push(`originals: "${originals[0].slice(0, 50).trim()}"`);
  if (/TELEX\s*RELEASE|SURRENDER/.test(all)) finalCues.push('telex release / surrendered');

  let subtype: BillOfLadingCues['subtype'] = null;
  let subtypeConfidence = 0.5;
  if (hasDraft) [subtype, subtypeConfidence] = ['draft_bill_of_lading', 0.9];
  else if (finalCues.length >= 2) [subtype, subtypeConfidence] = ['final_bill_of_lading', 0.9];
  return { familyConfidence, familyCues, subtype, subtypeConfidence, draftCues, finalCues };
}

// ───────────────────────── decision: type, family (member undecided) or triage ─────────────────────────

export interface ClassificationReport {
  /** Top two candidates, best first, with the confidence the decision used. */
  candidates: Array<{ docType: string; confidence: number; source: 'heuristic' | 'llm' }>;
  /** Phrases the model said its ranking rests on (verbatim from the document). */
  modelCues: string[];
  /** Title phrases the heuristic matched, and B/L markings it read. */
  heuristicEvidence: string[];
  billOfLading: Omit<BillOfLadingCues, 'subtype'> & { subtype: string | null } | null;
}

export interface ClassificationDecision {
  outcome: 'type' | 'family' | 'triage';
  docType: DocType | null;
  confidence: number;
  source: 'heuristic' | 'llm';
  family: DocFamily | null;
  report: ClassificationReport;
}

function sameCatalogue(f: DocFamily): boolean {
  const [a, ...rest] = DOC_FAMILIES[f].members.map((m) => JSON.stringify(DOC_FIELDS[m]));
  return rest.every((x) => x === a);
}

/**
 * Picks the document type (DECISIONS.md D-19, D-25):
 *   1. title heuristic; below 0.80 the model ranks candidates
 *   2. bill of lading: the family is certain at >= 0.80 from the title, the B/L form, or the model
 *      ranking B/L types first and second; draft vs final then comes only from the markings
 *   3. family certain, member undecided, same field catalogue -> 'family' (extract, ask one click)
 *   4. everything else keeps the 0.80 threshold -> 'type' or 'triage'
 */
export async function classifyDocument(
  deps: { llm: LlmProvider }, layout: LayoutDoc, heuristic: Classification, time: <T>(fn: () => Promise<T>) => Promise<T>,
): Promise<ClassificationDecision> {
  const bl = billOfLadingCues(layout);
  let docType = heuristic.docType;
  let conf = heuristic.confidence;
  let source: 'heuristic' | 'llm' = 'heuristic';
  let ranked: ClassificationReport['candidates'] = docType ? [{ docType, confidence: conf, source }] : [];
  let modelCues: string[] = [];

  const recognisedUnsupported = heuristic.docType === null && heuristic.confidence >= 0.9 && !heuristic.family;
  if (!recognisedUnsupported && (!docType || conf < CLASSIFY_THRESHOLD)) {
    const r = await time(() => deps.llm.classify(layout, CLASSIFIABLE));
    if (r.status === 'ok') {
      ranked = r.output.candidates
        .filter((c) => DocTypeZ.safeParse(c.docType).success)
        .map((c) => ({ docType: c.docType, confidence: llmConfidenceToScore(c.confidence), source: 'llm' as const }));
      modelCues = r.output.cues;
      docType = (ranked[0]?.docType as DocType | undefined) ?? null;
      conf = ranked[0]?.confidence ?? 0;
      source = 'llm';
    } else {
      docType = null;
      conf = 0;
    }
  }

  const report: ClassificationReport = {
    candidates: ranked.slice(0, 2), modelCues, heuristicEvidence: heuristic.evidence,
    billOfLading: bl.familyConfidence || familyOf(docType) === 'bill_of_lading' ? bl : null,
  };

  // Bill of lading: family first, then draft vs final from the markings.
  const modelFamily = Math.min(0.95, ranked.slice(0, 2).filter((c) => familyOf(c.docType) === 'bill_of_lading').reduce((a, c) => a + c.confidence, 0));
  const familyConf = Math.max(heuristic.family === 'bill_of_lading' ? 0.95 : 0, bl.familyConfidence, modelFamily);
  const pointsToBl = heuristic.family === 'bill_of_lading' || familyOf(docType) === 'bill_of_lading' || bl.familyConfidence >= CLASSIFY_THRESHOLD;
  if (familyConf >= CLASSIFY_THRESHOLD && pointsToBl) {
    if (bl.subtype) {
      return { outcome: 'type', docType: bl.subtype, confidence: Math.min(familyConf, bl.subtypeConfidence), source: 'heuristic', family: 'bill_of_lading', report };
    }
    if (sameCatalogue('bill_of_lading')) {
      return { outcome: 'family', docType: null, confidence: familyConf, source, family: 'bill_of_lading', report };
    }
  }

  if (!docType || conf < CLASSIFY_THRESHOLD) return { outcome: 'triage', docType, confidence: conf, source, family: null, report };
  return { outcome: 'type', docType, confidence: conf, source, family: familyOf(docType), report };
}
