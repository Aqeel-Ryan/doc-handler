import type { Customer, ImageReadView } from './types';

/** What a person has answered on "Check the request" so far: all of it local until the one button posts it (POST /rfqs/:id/check-request). Nothing starts answered. */
export interface CheckAnswers {
  customer: { chosen: Customer | null; contactId: string };
  name: { mode: 'none' | 'ok' | 'edit'; text: string };
  address: boolean;
  image: { ticked: boolean; vals: Record<string, string> };
  note: string;
  /** Round 5.0: the answers to an open dangerous-goods or temperature check (the two readings of the mail did not agree). Nothing starts answered. */
  cargo: CargoAnswers;
}
export interface CargoAnswers { dg: 'yes' | 'no' | null; reefer: 'yes' | 'no' | null; min: string; max: string; unit: 'C' | 'F' }
export const noCargoAnswers = (): CargoAnswers => ({ dg: null, reefer: null, min: '', max: '', unit: 'C' });
/** The sentence of the temperature question a reefer container raises (packages/intake/src/service/cargo-check.ts REEFER_BOX_ASK; a unit test keeps the two the same). */
export const REEFER_BOX_ASK = 'The container is a reefer: give its set temperature.';
/** The open dangerous-goods and temperature checks of an RFQ (its stored flags `check_dangerous_goods`, `check_reefer`). */
export const openCargoChecks = (flags: ReadonlyArray<{ kind: string }> | null | undefined): { dg: boolean; reefer: boolean } => ({
  dg: (flags ?? []).some((f) => f.kind === 'check_dangerous_goods'), reefer: (flags ?? []).some((f) => f.kind === 'check_reefer'),
});
/** A figure typed for the temperature: a number (comma or point), or null when the box is empty; undefined when it is not a number. */
export const tempFigure = (s: string): number | null | undefined => { const t = s.trim().replace(',', '.'); if (!t) return null; const n = Number(t); return /^[-+]?\d+(\.\d+)?$/.test(t) && Number.isFinite(n) ? n : undefined; };
/** The `cargo` part of the body: only what the person answered. A reefer "yes" goes only with at least one figure (the server refuses it without one, and says so). */
export function cargoBody(c: CargoAnswers, open: { dg: boolean; reefer: boolean }): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (open.dg && c.dg) out.dangerousGoods = c.dg === 'yes';
  if (open.reefer && c.reefer === 'no') out.reefer = { yes: false };
  if (open.reefer && c.reefer === 'yes') {
    const min = tempFigure(c.min), max = tempFigure(c.max);
    out.reefer = { yes: true, min: min === undefined ? null : min, max: max === undefined ? null : max, unit: c.unit };
  }
  return Object.keys(out).length ? out : null;
}
/** Which answer a refusal names (`error.params.answer`) and the sentence, in the reader's language. */
export interface Refusal { answer: string | null; text: string }

const BOOLEAN_FIELDS = new Set(['dangerous_goods', 'reefer']);
export const show = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
export const initialAnswers = (name: string, image: ImageReadView | null | undefined): CheckAnswers => ({
  customer: { chosen: null, contactId: '' },
  name: { mode: 'none', text: name },
  address: false,
  image: { ticked: false, vals: Object.fromEntries((image?.fields ?? []).map((f) => [f.name, show(f.value)])) },
  note: '',
  cargo: noCargoAnswers(),
});
/** The fields of the image reading the person changed (booleans as booleans). */
export function changedImageFields(view: ImageReadView, vals: Record<string, string>): Record<string, string | boolean> {
  return Object.fromEntries(view.fields.filter((f) => f.editable && vals[f.name] !== show(f.value)).map((f) => [f.name, BOOLEAN_FIELDS.has(f.name) ? vals[f.name] === 'true' : (vals[f.name] ?? '').trim()]));
}
/** The body of POST /rfqs/:id/check-request: only what the person answered. `start` adds "ask the partners". */
export function checkBody(a: CheckAnswers, o: { image: ImageReadView | null | undefined; start: boolean; needContact: boolean; partnerIds?: string[]; /** round 5.0: the open dangerous-goods / temperature checks */ cargoOpen?: { dg: boolean; reefer: boolean }; /** the screen showed recommended values: the button accepts them (decision 46) */ accept?: boolean; /** the fields the person took into their own hands with Edit: the server does not accept a recommendation for them */ edited?: readonly string[] }): Record<string, unknown> {
  const b: Record<string, unknown> = {};
  if (a.customer.chosen && (!o.needContact || a.customer.contactId)) b.customer = { customerId: a.customer.chosen.id, ...(a.customer.contactId ? { contactId: a.customer.contactId } : {}) };
  if (a.name.mode === 'ok') b.name = { confirm: true };
  else if (a.name.mode === 'edit' && a.name.text.trim()) b.name = { correct: a.name.text.trim() };
  if (a.address) b.address = { confirm: true };
  if (a.image.ticked && o.image) { const f = changedImageFields(o.image, a.image.vals); b.image = { confirm: true, ...(Object.keys(f).length ? { fields: f } : {}) }; }
  if (a.note.trim().length >= 3) b.release = { note: a.note.trim() };
  const cargo = o.cargoOpen ? cargoBody(a.cargo, o.cargoOpen) : null;
  if (cargo) b.cargo = cargo;
  if (o.accept) { b.accept = true; if (o.edited?.length) b.edited = [...o.edited]; }
  if (o.start) b.start = o.partnerIds?.length ? { partnerIds: o.partnerIds } : {};
  return b;
}
