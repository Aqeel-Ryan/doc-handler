/**
 * LLM_MODE: how model calls are made. `replay` (the default) answers only from recorded cassettes and never calls a model; `cassette` is the older name for the same thing.
 * `record` calls the model and writes the answers down; `fill` replays what is recorded and records what is missing; `live` calls the model and records nothing. Everything but replay
 * costs money and sends text to a model provider, so it is chosen per command (`LLM_MODE=record pnpm ...`), never left on in a shell or in `.env`.
 */
export type LlmModeName = 'replay' | 'record' | 'fill' | 'live';
export const LLM_MODES: readonly string[] = ['replay', 'cassette', 'record', 'fill', 'live'];

/** The mode named by the environment, with `cassette` read as `replay`. An unknown value is an error, not a guess (a typo must never fall through to a paid mode). */
export function llmModeOf(env: NodeJS.ProcessEnv = process.env): LlmModeName {
  const raw = env.LLM_MODE?.trim() || 'replay';
  if (!LLM_MODES.includes(raw)) throw new Error(`LLM_MODE=${raw} is not one of ${LLM_MODES.join(', ')}`);
  return raw === 'cassette' ? 'replay' : (raw as LlmModeName);
}

/** The mode under the name the cassette classes use internally (`replay` is their `cassette`). */
export function internalLlmMode(env: NodeJS.ProcessEnv = process.env): 'live' | 'record' | 'cassette' | 'fill' {
  const m = llmModeOf(env);
  return m === 'replay' ? 'cassette' : m;
}
