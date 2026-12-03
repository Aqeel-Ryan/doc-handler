import type { MessagesCreate } from './claude-json.ts';
import { costOf } from './prices.ts';

/**
 * Wraps a client so a script cannot spend more than a cap: before each call it stops when the number of calls or the money spent (from the API's own token counts)
 * has reached the limit. Used by the recording run; the product never uses it. `stats` is live.
 */
export class CapReached extends Error {}
export interface CapStats { calls: number; spent: number; capHit: boolean; refusals: string[] }

export function cappedClient(real: MessagesCreate, cap: { maxCalls: number; maxUsd: number }): { client: MessagesCreate; stats: CapStats } {
  const forward = real.beta.messages['create'].bind(real.beta.messages);
  const stats: CapStats = { calls: 0, spent: 0, capHit: false, refusals: [] };
  const client: MessagesCreate = {
    beta: { messages: { async create(p) {
      if (stats.calls >= cap.maxCalls || stats.spent + 0.004 > cap.maxUsd) { stats.capHit = true; throw new CapReached(`cap reached after ${stats.calls} calls, USD ${stats.spent.toFixed(4)}`); }
      stats.calls++;
      try {
        const r = await forward(p);   // the caller's parameters, untouched (sampling was already set by the reader)
        stats.spent += costOf(String(p.model), { input: r.usage?.input_tokens ?? 0, output: r.usage?.output_tokens ?? 0 }).cost ?? 0.002;
        return r;
      } catch (e) {
        stats.spent += 0.0005;
        stats.refusals.push(`${String((e as { status?: number }).status ?? '')} ${String((e as Error).message ?? e).slice(0, 240)}`);
        throw e;
      }
    } } },
  };
  return { client, stats };
}
