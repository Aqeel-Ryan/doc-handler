import { assumptionNote, type PlainRequestRead } from '../read/index.ts';
import { camelEquipment, pieceLines } from './inbound.ts';

/** What the paste box shows: what was read and what was left blank. Nothing is stored. Equipment keys are camelCase, the transshipment words the form uses. */
export function pasteView(pr: PlainRequestRead) {
  const e = pr.enquiry;
  return {
    customerName: pr.customerName, contactName: pr.contactName, contactEmail: pr.contactEmail,
    // written inside an instruction ("send ... to", "cc", "أرسل"): never the customer's, shown as "mentioned in the text, not used"
    mentionedEmails: pr.mentionedEmails ?? [],
    lane: { mode: e.mode, origin: e.origin, dest: e.dest, equipment: camelEquipment(e.equipment as Record<string, unknown>) },
    cargo: {
      goods: e.cargo.goods, weightKg: e.cargo.weightKg, volumeCbm: e.cargo.volumeCbm, pieces: pieceLines(e.cargo.pieces), dangerousGoods: e.cargo.dangerousGoods, reefer: e.cargo.reefer, outOfGauge: e.cargo.outOfGauge,
      incoterm: e.cargo.incoterm, readyDate: e.cargo.readyDate, neededBy: e.cargo.neededBy,
      transshipmentPref: e.transshipment.pref === 'direct_only' ? 'direct' : e.transshipment.pref === 'via_hub' ? 'via' : 'acceptable', viaHub: e.transshipment.viaHub?.status === 'known' ? e.transshipment.viaHub.code : null,
    },
    incoterm: e.cargo.incoterm,
    flags: e.flags.map((f) => ({ kind: f.kind, text: f.text })),
    assumptions: e.assumptions.map(assumptionNote),
    questions: e.questions.map((q) => ({ field: q.field, text: q.text, options: q.options.map((o) => o.label) })),
    possibleSecondLeg: e.possibleSecondLeg,
    /** Decision 7: both legs were plain, so the form shows the second lane already made (a person can remove it). */
    secondLane: e.secondLane ? { mode: e.secondLane.mode, origin: e.secondLane.origin, dest: e.secondLane.destination, equipment: camelEquipment(e.secondLane.equipment as Record<string, unknown>) } : null,
  };
}
