/**
 * Which model answers which task. One table; every call site asks modelFor.
 * Haiku for classifying mail and extracting RFQs and inside requests; Sonnet for partner quotes (money) and for reading images, later.
 * Overrides by environment: LLM_EXTRACT_MODEL, LLM_CLASSIFY_MODEL, LLM_QUOTE_MODEL, LLM_VISION_MODEL, LLM_AQEEL_MODEL, LLM_MOOD_MODEL. Opus is refused unless LLM_ALLOW_OPUS=1.
 */
export const HAIKU = 'claude-haiku-5-5';
export const SONNET = 'claude-sonnet-5-5';

export const TASKS = ['enquiry', 'plain-request', 'mail-classify', 'customer-answer', 'partner-quote', 'vision-read', 'vision-read-second', 'aqeel-plan', 'aqeel-answer', 'aqeel-polish', 'mood-read'] as const;
export type Task = (typeof TASKS)[number];

const ROUTES: Readonly<Record<Task, { model: string; envVar: string }>> = {
  'enquiry': { model: HAIKU, envVar: 'LLM_EXTRACT_MODEL' },
  'plain-request': { model: HAIKU, envVar: 'LLM_EXTRACT_MODEL' },
  'mail-classify': { model: HAIKU, envVar: 'LLM_CLASSIFY_MODEL' },
  'customer-answer': { model: HAIKU, envVar: 'LLM_CLASSIFY_MODEL' },
  'partner-quote': { model: SONNET, envVar: 'LLM_QUOTE_MODEL' },
  'vision-read': { model: SONNET, envVar: 'LLM_VISION_MODEL' },
  // the second, independent reading of an image (round 4.0, LEARNING.md 3.7): the same model as the first, its own task name (its own count, cap and recordings)
  'vision-read-second': { model: SONNET, envVar: 'LLM_VISION_MODEL' },
  'aqeel-plan': { model: HAIKU, envVar: 'LLM_AQEEL_MODEL' },
  'aqeel-answer': { model: HAIKU, envVar: 'LLM_AQEEL_MODEL' },
  'aqeel-polish': { model: HAIKU, envVar: 'LLM_AQEEL_MODEL' },
  // the mood read (decision 37 item 3) was routed to Haiku by the unknown-name default; the row keeps that model, so no recording changes key
  'mood-read': { model: HAIKU, envVar: 'LLM_MOOD_MODEL' },
};

export class RoutingConfigError extends Error {}

export const isTask = (name: string): name is Task => (TASKS as readonly string[]).includes(name);

/** The model for a task, with the environment override applied. Throws RoutingConfigError for an Opus model without LLM_ALLOW_OPUS=1. */
export function modelFor(task: Task, env: NodeJS.ProcessEnv = process.env): string {
  const r = ROUTES[task];
  const model = env[r.envVar]?.trim() || r.model;
  if (/opus/i.test(model) && env.LLM_ALLOW_OPUS !== '1') throw new RoutingConfigError(`${task} names ${model}: Opus is refused (set LLM_ALLOW_OPUS=1 only for an evaluation).`);
  return model;
}

/** Every route, resolved: for an ops screen or a report. */
export const allRoutes = (env: NodeJS.ProcessEnv = process.env) => TASKS.map((task) => ({ task, model: modelFor(task, env) }));
