/**
 * Sampling parameters for every model call, in one place. Current Claude models reject `temperature` (400 "deprecated for this model"), so it is sent only to a model the owner has named
 * as accepting it (LLM_TEMPERATURE_ZERO_MODELS, a comma list of model-name prefixes; empty today). What makes a read repeatable today: strict structured output, low effort and the recorded cassettes.
 */
export function samplingParams(model: string, env: NodeJS.ProcessEnv = process.env): { temperature?: 0 } {
  const ok = (env.LLM_TEMPERATURE_ZERO_MODELS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return ok.some((prefix) => model.startsWith(prefix)) ? { temperature: 0 } : {};
}
