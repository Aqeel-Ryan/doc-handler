/**
 * Determinism of model calls (D-60). The aim is temperature 0 on every extraction and classification call. **Verified on 22 Nov 2026 with one call each: claude-haiku-5-5 and
 * claude-sonnet-5-5 both answer 400 "`temperature` is deprecated for this model"**, so sending it would break every live call. It is therefore sent only to a model the owner has
 * named as accepting it (LLM_TEMPERATURE_ZERO_MODELS, a comma list of model-name prefixes; empty today). Every call site gets its sampling parameters here, so there is one place to
 * change when that is no longer true, and a test fails if a call site builds its own. What makes a read repeatable today is: strict structured output, low effort, grounding checks in
 * code, the extraction cache, and the recorded cassettes that every test and golden run replays.
 */
export function samplingParams(model: string, env: NodeJS.ProcessEnv = process.env): { temperature?: 0 } {
  const ok = (env.LLM_TEMPERATURE_ZERO_MODELS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return ok.some((prefix) => model.startsWith(prefix)) ? { temperature: 0 } : {};
}
