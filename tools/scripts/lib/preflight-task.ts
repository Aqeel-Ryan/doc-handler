// The pre-flight request (round 3.3): one tiny synthetic Haiku call that tells whether the provider accepts calls now (key, credit, model), before a recording run spends anything.
// The instruction is registered (tools/dev/prompt-registry.ts, prompts/preflight/v1.md) like every instruction sent to a model. It is never recorded and never replayed.
import type { JsonTask } from '../../../packages/kernel/src/index.ts';

export const PREFLIGHT_TASK = 'preflight';
export const PREFLIGHT_INSTRUCTIONS = 'This is a connection check. Answer with ok set to true.';
export const PREFLIGHT_SCHEMA: Record<string, unknown> = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
export const PREFLIGHT_TEXT = 'Connection check.';
/** Small on purpose: the answer is {"ok":true}. */
export const PREFLIGHT_MAX_TOKENS = 64;

export const preflightTask = (): JsonTask => ({ name: PREFLIGHT_TASK, instructions: PREFLIGHT_INSTRUCTIONS, schema: PREFLIGHT_SCHEMA, text: PREFLIGHT_TEXT, maxTokens: PREFLIGHT_MAX_TOKENS });
