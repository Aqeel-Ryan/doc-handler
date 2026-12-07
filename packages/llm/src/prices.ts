/**
 * Prices, USD per million tokens (Anthropic's page as read 19 to 21 Nov 2026; re-check when Anthropic announces a change).
 * Haiku 5.5 is tiered by the size of the PROMPT of one request: up to 100,000 tokens one price, above it the long price.
 * LLM_PRICES (JSON) replaces the entry of any model it names: {"claude-haiku-5-5":{"in":0.1,"out":0.5,"longIn":0.5,"longOut":2.5,"longAbove":100000,"currency":"USD"}}.
 * A model with no price has cost null, never an invented one.
 */
export interface Price { in: number; out: number; currency?: string; longIn?: number; longOut?: number; longAbove?: number }
export const DEFAULT_PRICES: Readonly<Record<string, Price>> = {
  'claude-haiku-5-5': { in: 0.10, out: 0.50, longIn: 0.50, longOut: 2.50, longAbove: 100_000, currency: 'USD' },
  'claude-sonnet-5-5': { in: 2, out: 10, currency: 'USD' },
};

export function priceFor(model: string, env: NodeJS.ProcessEnv = process.env): Price | null {
  let over: Record<string, Price> = {};
  try { over = JSON.parse(env.LLM_PRICES || '{}') as Record<string, Price>; } catch { return null; } // a broken override is not silently replaced by the defaults
  const p = over[model] ?? DEFAULT_PRICES[model];
  return p && Number.isFinite(p.in) && Number.isFinite(p.out) ? p : null;
}

/** `cacheWrite` / `cacheRead`: the prompt-cache tokens the API reports beside `input` (round 3.3, P12): written at 1.25 times and read at 0.1 times the input price (5-minute cache). */
export interface Tokens { input: number; output: number; cacheWrite?: number; cacheRead?: number }
export const CACHE_WRITE_FACTOR = 1.25;
export const CACHE_READ_FACTOR = 0.1;

/** Pure: the cost of one call, rounded to 6 places. */
export function costOf(model: string, tokens: Tokens, env: NodeJS.ProcessEnv = process.env): { cost: number | null; currency: string | null } {
  const p = priceFor(model, env);
  if (!p) return { cost: null, currency: null };
  const write = tokens.cacheWrite ?? 0, read = tokens.cacheRead ?? 0;
  const prompt = tokens.input + write + read;   // the size of the prompt decides the long tier, cached or not
  const long = p.longAbove !== undefined && prompt > p.longAbove && Number.isFinite(p.longIn) && Number.isFinite(p.longOut);
  const [pin, pout] = long ? [p.longIn!, p.longOut!] : [p.in, p.out];
  const inputCost = tokens.input * pin + write * pin * CACHE_WRITE_FACTOR + read * pin * CACHE_READ_FACTOR;
  return { cost: Math.round(((inputCost + tokens.output * pout) / 1_000_000) * 1e6) / 1e6, currency: p.currency ?? null };
}
