import type { JsonReader } from '@spot/kernel';
import type { PartnerReplyRead, ReadPartnerReply, ReplyMail } from '../contracts.ts';
import { QUOTE_INSTRUCTIONS, QUOTE_SCHEMA, ModelQuoteZ, combine, type ModelQuote } from './model.ts';
import { heuristicQuote } from './rules.ts';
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
export const askedFor =(ctx: Parameters<ReadPartnerReply>[1]): string => {
  const eq = ctx.lane.equipment;
  const bits = [ctx.lane.mode, eq.container_type, eq.count ? `x${eq.count}` : null, eq.cbm ? `${eq.cbm} cbm` : null, eq.kg ? `${eq.kg} kg` : null, eq.chargeable_kg ? `${eq.chargeable_kg} kg chargeable` : null, eq.trucks ? `${eq.trucks} truck(s)` : null, eq.pallets ? `${eq.pallets} pallet(s)` : null].filter(Boolean);
  return `Mail date: ${ctx.today.toISOString().slice(0, 10)}. We asked for: ${bits.join(' ')}. If a rate sheet lists several sizes or modes, report the price for that one.\n\n`;
};

/**
 * Reads a partner's reply. The rules read first; with a model, it reads the whole structure and the rules CHECK it (every figure must be in the mail); where the
 * two disagree about the price nothing is taken. Without a model, or when its call fails, the rules' reading stands (`modelFailed` says the call failed).
 */
export const readPartnerReply: ReadPartnerReply = async (mail: ReplyMail, ctx) => {
  const rules = heuristicQuote(mail, ctx.today, ctx.lane);
  const rulesOnly = (modelFailed: boolean, notes: string[]) => ({ read: rules as PartnerReplyRead, usedModel: false, modelFailed, notes });
  if (!ctx.reader) return rulesOnly(false, []);
  const text = modelText(mail);
  const { data, failed } = await askModel(ctx.reader, `${askedFor(ctx)}${text}`);
  if (failed) return rulesOnly(true, ['The model call failed: the rules’ reading stands.']);
  if (!data) return rulesOnly(false, ['The model gave no usable answer: the rules’ reading stands.']);
  const { read, checks } = combine(data, text, rules, ctx.today);
  return { read, usedModel: true, modelFailed: false, notes: [...checks.blocking, ...checks.notes] };
};
