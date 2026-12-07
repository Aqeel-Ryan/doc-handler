import type { JsonTask } from '@spot/kernel';

/**
 * The runtime brand of the raw reader (NAME-SHIELD.md 2.2 layer 2): the raw ClaudeJsonReader is made only with this token, and only the gateway (createGateway, gateway.ts)
 * holds it. Nothing outside packages/llm/src may import this folder (the lint rule and tools/dev/check-boundaries.mjs refuse it), so a `new ClaudeJsonReader` anywhere else
 * cannot be written; one made without the token throws at once.
 * ShieldedTask: the type of a task the gateway has shielded. The raw reader's readJson takes nothing else.
 */
export const GATEWAY_MINT: unique symbol = Symbol('spot.llm.gateway');
declare const SHIELDED: unique symbol;
export type ShieldedTask = JsonTask & { readonly [SHIELDED]: true };
/** Only the gateway calls this, after shielding (or, for the test-only unshielded gateway, on purpose). */
export const markShielded = (t: JsonTask): ShieldedTask => t as ShieldedTask;
export class RawReaderOutsideGateway extends Error {
  constructor() { super('The raw model reader is made only by createGateway (@spot/llm): every model call goes through the name shield (decision 28).'); this.name = 'RawReaderOutsideGateway'; }
}
