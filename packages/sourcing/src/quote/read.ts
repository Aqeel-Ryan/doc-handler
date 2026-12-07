import type { JsonReader } from '@spot/kernel';
import { markAssumedCurrency } from './assumed.ts';
import type { PartnerReplyRead, ReadPartnerReply, ReplyMail } from '../contracts.ts';
import { forwardedPriceForPerson, groundModelRead } from './grounded.ts';
import { QUOTE_INSTRUCTIONS, QUOTE_SCHEMA, ModelQuoteZ, type ModelQuote } from './model.ts';
import { heuristicQuote, type RulesRead } from './rules.ts';
import { modelText } from './text.ts';

/** The task name the model is asked under (the recording of a live run is found by it). */
export const PARTNER_QUOTE_TASK = 'partner-quote';

/**
 * Asks the model. A failed call (the reader's `failures` went up, or it threw) is NOT an opinion: `failed` says so and the rules' reading stands.
 * An answer that does not fit the structure is no opinion either, but not a failure.
 */
export async function askModel(reader: JsonReader, text: string): Promise<{ data: ModelQuote | null; failed: boolean }> {
  const before = reader.failures ?? 0;
  let threw = false;
  const raw = await reader.readJson({ name: PARTNER_QUOTE_TASK, instructions: QUOTE_INSTRUCTIONS, schema: QUOTE_SCHEMA, text, maxTokens: 4000 }).catch(() => { threw = true; return null; });
  const failed = threw || (reader.failures ?? 0) > before;
  if (failed) return { data: null, failed: true };
  const parsed = ModelQuoteZ.safeParse(raw);
  return { data: parsed.success ? parsed.data : null, failed: false };
}

/** The lane the request was for is told to the model so a rate sheet that lists several sizes or modes is read for that one. */
export const askedFor = (ctx: Parameters<ReadPartnerReply>[1]): string => {
  const eq = ctx.lane.equipment;
  const bits = [ctx.lane.mode, eq.container_type, eq.count ? `x${eq.count}` : null, eq.cbm ? `${eq.cbm} cbm` : null, eq.kg ? `${eq.kg} kg` : null, eq.chargeable_kg ? `${eq.chargeable_kg} kg chargeable` : null, eq.trucks ? `${eq.trucks} truck(s)` : null, eq.pallets ? `${eq.pallets} pallet(s)` : null].filter(Boolean);
  return `Mail date: ${ctx.today.toISOString().slice(0, 10)}. We asked for: ${bits.join(' ')}. If a rate sheet lists several sizes or modes, report the price for that one.\n\n`;
};

/** What the rules read, as the fallback reading: a quote is marked unsure (nobody checked it against the model) and read_by 'rules'. */
const asFallback = (rules: RulesRead): PartnerReplyRead => (rules?.kind === 'quote' ? { ...rules, confidence: 'unsure', read_by: 'rules' } : rules);

/**
 * Reads a partner's reply. THE MODEL READS FIRST: it returns every value with the sentence of the mail it came from, and the code checks each value against the mail (grounded.ts);
 * a value that fails is dropped. The rules' own reading is only a cross-check on the price: where they differ nothing is taken and both are shown.
 * Without a model, or when its call fails, the rules' reading stands, marked unsure (`modelFailed` says the call failed).
 */
export const readPartnerReply: ReadPartnerReply = async (mail: ReplyMail, ctx) => {
  const rules = heuristicQuote(mail, ctx.today, ctx.lane);
  const text = modelText(mail);
  // a price written only in a forwarded message is offered to a person, never taken (forwardedPriceForPerson), on either path
  const rulesOnly = (modelFailed: boolean, notes: string[]) => { const f = forwardedPriceForPerson(asFallback(rules), mail); return { read: markAssumedCurrency(f.read, text), usedModel: false, modelFailed, notes: [...notes, ...f.notes] }; };
  if (!ctx.reader) return rulesOnly(false, []);
  const { data, failed } = await askModel(ctx.reader, `${askedFor(ctx)}${text}`);
  if (failed) return rulesOnly(true, ['The model call failed: the rules’ reading stands.']);
  if (!data) return rulesOnly(false, ['The model gave no usable answer: the rules’ reading stands.']);
  const grounded = groundModelRead(data, text, ctx, rules);
  const f = forwardedPriceForPerson(grounded.read, mail);
  return { read: markAssumedCurrency(f.read, text), usedModel: true, modelFailed: false, notes: [...grounded.notes, ...f.notes] };
};
