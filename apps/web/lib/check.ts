import type { Customer, ImageReadView } from './types';

/** What a person has answered on "Check the request" so far: all of it local until the one button posts it (POST /rfqs/:id/check-request). Nothing starts answered. */
export interface CheckAnswers {
  customer: { chosen: Customer | null; contactId: string };
  name: { mode: 'none' | 'ok' | 'edit'; text: string };
  address: boolean;
  image: { ticked: boolean; vals: Record<string, string> };
  note: string;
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
});
/** The fields of the image reading the person changed (booleans as booleans). */
export function changedImageFields(view: ImageReadView, vals: Record<string, string>): Record<string, string | boolean> {
  return Object.fromEntries(view.fields.filter((f) => f.editable && vals[f.name] !== show(f.value)).map((f) => [f.name, BOOLEAN_FIELDS.has(f.name) ? vals[f.name] === 'true' : (vals[f.name] ?? '').trim()]));
}
/** The body of POST /rfqs/:id/check-request: only what the person answered. `start` adds "ask the partners". */
export function checkBody(a: CheckAnswers, o: { image: ImageReadView | null | undefined; start: boolean; needContact: boolean; partnerIds?: string[]; /** the screen showed recommended values: the button accepts them (decision 46) */ accept?: boolean; /** the fields the person took into their own hands with Edit: the server does not accept a recommendation for them */ edited?: readonly string[] }): Record<string, unknown> {
  const b: Record<string, unknown> = {};
  if (a.customer.chosen && (!o.needContact || a.customer.contactId)) b.customer = { customerId: a.customer.chosen.id, ...(a.customer.contactId ? { contactId: a.customer.contactId } : {}) };
  if (a.name.mode === 'ok') b.name = { confirm: true };
  else if (a.name.mode === 'edit' && a.name.text.trim()) b.name = { correct: a.name.text.trim() };
  if (a.address) b.address = { confirm: true };
  if (a.image.ticked && o.image) { const f = changedImageFields(o.image, a.image.vals); b.image = { confirm: true, ...(Object.keys(f).length ? { fields: f } : {}) }; }
  if (a.note.trim().length >= 3) b.release = { note: a.note.trim() };
  if (o.accept) { b.accept = true; if (o.edited?.length) b.edited = [...o.edited]; }
  if (o.start) b.start = o.partnerIds?.length ? { partnerIds: o.partnerIds } : {};
  return b;
}
