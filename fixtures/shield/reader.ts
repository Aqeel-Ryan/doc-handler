// The replay reader of the evals and the replay tests: the name-shield gateway with the FIXTURE dictionary, answering from cassettes only (no key, no network: a call that
// reaches the client throws). A missing cassette is counted, so a case whose shielded text has no recording yet is reported as "pending re-record", never as a wrong answer.
import type { JsonReader, JsonTask } from '../../packages/kernel/src/index.ts';
import { CassetteMissing, createGateway, fixedDictionary, type GatewayOptions, type ShieldedReader } from '../../packages/llm/src/index.ts';
import { FIXTURE_DICTIONARY } from './dictionary.ts';

const noNetwork = { beta: { messages: { create: async () => { throw new Error('a replay never calls a model'); } } } };

/** The gateway over the cassettes, shielding with the fixture dictionary. */
export const fixtureGateway = (o: Partial<GatewayOptions> = {}): ShieldedReader =>
  createGateway({ mode: 'replay', client: noNetwork as never, dictionary: fixedDictionary(FIXTURE_DICTIONARY), ...o });

/** A replay reader that also counts missing cassettes (a reader may catch the error itself: the count still says the case is pending). */
export interface PendingReader extends JsonReader { readonly gateway: ShieldedReader; missing: number; reset(): void }
export function pendingReader(o: Partial<GatewayOptions> = {}): PendingReader {
  const gateway = fixtureGateway(o);
  const r = {
    id: gateway.id, gateway, missing: 0,
    reset() { r.missing = 0; },
    get failures() { return gateway.failures; },
    async readJson(t: JsonTask) {
      try { return await gateway.readJson(t); } catch (e) { if (e instanceof CassetteMissing) r.missing++; throw e; }
    },
  };
  return r;
}
