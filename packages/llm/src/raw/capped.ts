import type { MessagesCreate } from './claude-json.ts';
import { costOf } from '../prices.ts';

/**
 * Wraps a client so a script cannot spend more than a cap: before each call it stops when the number of calls or the money spent (from the API's own token counts)
 * has reached the limit. Used by the recording run; the product never uses it. `stats` is live.
 *
 * The cap counts every call sent to the provider: `calls` = `answered` + `refused`. A call the provider answered is `answered`; a call it refused or that failed
 * (any error the SDK gives up on, after its own retries: 400 invalid_request / credit balance, 401, 403, 404, 429, 5xx, a lost connection) is `refused`.
 * With `stopOnRefusal` (what every recording script uses, round 3.3) the FIRST refusal stops the run: it is said on stderr at once, `stats.stopped` names it,
 * and every later request is turned away here without being sent (ProviderStopped; not counted, costs nothing). The reader still sees each of these as a failed
 * call (null), exactly as in the product, so a script ends its loop on `stats.stopped`, writes what it has, and exits non-zero.
 */
export class CapReached extends Error {}
/** A request turned away without being sent, because the provider refused an earlier call of the same run. */
export class ProviderStopped extends Error {}
export interface CapStats {
  /** Calls sent to the provider: answered + refused. What the cap counts. */
  calls: number;
  answered: number;
  refused: number;
  spent: number;
  capHit: boolean;
  /** Set at the first refusal when stopOnRefusal is on: "<status> <error type>", e.g. "400 invalid_request_error". */
  stopped: string | null;
  refusals: string[];
}

export const emptyCapStats = (): CapStats => ({ calls: 0, answered: 0, refused: 0, spent: 0, capHit: false, stopped: null, refusals: [] });

/** The HTTP status and the API's error type of a provider error (never its headers or the request: nothing that could carry the key). */
export function refusalOf(e: unknown): { status: string; type: string; message: string } {
  const x = e as { status?: number; type?: string | null; error?: { type?: string; error?: { type?: string } }; name?: string; message?: string };
  const status = x?.status != null ? String(x.status) : 'no-status';
  const type = x?.error?.error?.type ?? x?.type ?? (x?.error?.type && x.error.type !== 'error' ? x.error.type : null) ?? x?.name ?? 'error';
  return { status, type: String(type), message: String(x?.message ?? e).slice(0, 240) };
}

export function cappedClient(real: MessagesCreate, cap: { maxCalls: number; maxUsd: number }, opts: { stopOnRefusal?: boolean; log?: (line: string) => void } = {}): { client: MessagesCreate; stats: CapStats } {
  const forward = real.beta.messages['create'].bind(real.beta.messages);
  const log = opts.log ?? ((line: string) => console.error(line));
  const stats = emptyCapStats();
  const client: MessagesCreate = {
    beta: { messages: { async create(p) {
      if (stats.stopped) throw new ProviderStopped(`not sent: the provider refused an earlier call (${stats.stopped}); the run stops`);
      if (stats.calls >= cap.maxCalls || stats.spent + 0.004 > cap.maxUsd) { stats.capHit = true; throw new CapReached(`cap reached after ${stats.calls} calls, USD ${stats.spent.toFixed(4)}`); }
      stats.calls++;
      try {
        const r = await forward(p);   // the caller's parameters, untouched (sampling was already set by the reader)
        stats.answered++;
        stats.spent += costOf(String(p.model), { input: r.usage?.input_tokens ?? 0, output: r.usage?.output_tokens ?? 0, cacheWrite: r.usage?.cache_creation_input_tokens ?? 0, cacheRead: r.usage?.cache_read_input_tokens ?? 0 }).cost ?? 0.002;
        return r;
      } catch (e) {
        stats.refused++;
        stats.spent += 0.0005;
        const r = refusalOf(e);
        stats.refusals.push(`${r.status} ${r.type}: ${r.message}`);
        if (opts.stopOnRefusal && !stats.stopped) {
          stats.stopped = `${r.status} ${r.type}`;
          log(`[record] PROVIDER REFUSED a call (${r.status} ${r.type}): ${r.message}\n[record] The run stops now: no further call is sent. What was recorded so far is kept; the report counts this call as refused.`);
        }
        throw e;
      }
    } } },
  };
  return { client, stats };
}
