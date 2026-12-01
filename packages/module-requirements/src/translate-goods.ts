import type { LlmProvider } from '@marsa/kernel';

/**
 * The Arabic description of a goods line for a declaration: a translation of what the invoice says the goods ARE, never the tariff's own Arabic text (that names a category and is often just
 * "أخرى", other). One short model call (the small model), recorded like every other call and logged in the usage log. The result is a draft: a declarant confirms or edits it.
 */
export const TRANSLATE_GOODS_PROMPT_VERSION = 'goods-ar-1';
const SYSTEM = `You translate the description of goods from a commercial invoice into Arabic for a customs declaration. Translate what the goods are, in plain trade Arabic, as a customs broker would write it. Keep brand names, model numbers, sizes and units as written. Do not use a tariff category such as "other" or "أخرى". Answer with JSON only: {"arabic": "<the Arabic description>"}.`;
const SCHEMA = { type: 'object', properties: { arabic: { type: 'string' } }, required: ['arabic'], additionalProperties: false };
const validate = (x: unknown): { success: true; data: { arabic: string } } | { success: false; error: string } => {
  const a = (x as { arabic?: unknown } | null)?.arabic;
  if (typeof a !== 'string') return { success: false, error: 'arabic must be a string' };
  const t = a.trim();
  if (t.length < 2 || t.length > 300) return { success: false, error: 'arabic has the wrong length' };
  if (!/[؀-ۿ]/.test(t)) return { success: false, error: 'arabic has no Arabic letters' };
  if (/^(أخرى|اخرى|غير مدرج)$/.test(t)) return { success: false, error: 'a tariff category is not a description of the goods' };
  return { success: true, data: { arabic: t } };
};

export type Translation = { status: 'ok'; text: string } | { status: 'unavailable'; reason: string };
export async function translateGoods(llm: LlmProvider, model: string, description: string): Promise<Translation> {
  const d = description.trim().slice(0, 500);
  if (!d) return { status: 'unavailable', reason: 'The line has no description to translate.' };
  if (!llm.generate) return { status: 'unavailable', reason: 'No model is connected on this server.' };
  try {
    const r = await llm.generate({ purpose: 'goods_arabic', promptVersion: TRANSLATE_GOODS_PROMPT_VERSION, model, effort: 'low', system: SYSTEM, user: `Goods description: ${d}`, schema: SCHEMA, validate, maxTokens: 300 });
    return r.status === 'ok' ? { status: 'ok', text: r.output.arabic } : { status: 'unavailable', reason: 'The model gave no usable answer.' };
  } catch (e) {
    return { status: 'unavailable', reason: (e as Error).message.slice(0, 160) };
  }
}
