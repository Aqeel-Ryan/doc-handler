/**
 * Model routing: task -> primary -> escalation -> triggers. One table; every call site asks it which model to use.
 *
 * Defaults (21 Nov 2026): Haiku 5.5 is the primary everywhere except HS suggestion and declaration draft (Sonnet 5.5). Sonnet 5.5 is the
 * escalation for structure (scan), vision read, supplier invoice (scan), a hard forwarded thread and an ambiguous invoice-line match.
 * NO OPUS in the live pipeline: resolving a route to an Opus model throws unless LLM_ALLOW_OPUS=1 (an eval may want one).
 * Escalation is per document / per field, never a whole shipment: callers pass only the affected fields to the escalated model.
 *
 * Overrides: LLM_ROUTING = JSON {"<task>": {"primary": "...", "escalation": "..." | null}} merged over the defaults; the older per-task
 * variables (LLM_EXTRACT_MODEL, LLM_CLASSIFY_MODEL, LLM_VISION_MODEL, LLM_SORT_MODEL, LLM_STATUS_MODEL, LLM_ALEX_MODEL, LLM_SALES_MODEL,
 * LLM_QUOTE_MODEL, LLM_SECOND_READ_MODEL) still set the primary (or, for the second read, the escalation) of the task they always meant.
 */
export const HAIKU = 'claude-haiku-5-5';
export const SONNET = 'claude-sonnet-5-5';

export const TASKS = [
  'classify', 'mail-sort', 'status-mail', 'structure-digital', 'structure-scan', 'vision-read', 'supplier-invoice-scan',
  'hs-suggestion', 'declaration-draft', 'invoice-line-match', 'alex-tool-choice', 'build-with-alex', 'partner-quote',
] as const;
export type Task = typeof TASKS[number];

export const TRIGGERS = [
  'low_confidence',        // the field was read with "likely"/"unsure", or held below the auto-apply threshold
  'failed_check',          // a sanity or consistency check failed (ISO 6346 check digit, weights, dates, totals)
  'noisy_scan',            // the page measured above NOISY_ABOVE
  'ocr_vision_conflict',   // the OCR reading and the vision reading disagree on the field
  'arabic_handwriting',    // handwritten Arabic: OCR is weakest here
  'hard_thread',           // a forwarded thread with several conversations or languages
  'ambiguous_match',       // more than one invoice line fits, or none fits clearly
] as const;
export type Trigger = typeof TRIGGERS[number];

export interface Route { primary: string; escalation: string | null; triggers: readonly Trigger[] }

const none: readonly Trigger[] = [];
export const DEFAULT_ROUTES: Readonly<Record<Task, Route>> = {
  'classify':              { primary: HAIKU,  escalation: null,   triggers: none },
  'mail-sort':             { primary: HAIKU,  escalation: SONNET, triggers: ['hard_thread'] },
  'status-mail':           { primary: HAIKU,  escalation: null,   triggers: none },
  'structure-digital':     { primary: HAIKU,  escalation: null,   triggers: ['low_confidence', 'failed_check'] },
  'structure-scan':        { primary: HAIKU,  escalation: SONNET, triggers: ['low_confidence', 'failed_check', 'noisy_scan', 'ocr_vision_conflict', 'arabic_handwriting'] },
  'vision-read':           { primary: HAIKU,  escalation: SONNET, triggers: ['low_confidence', 'noisy_scan', 'ocr_vision_conflict', 'arabic_handwriting'] },
  'supplier-invoice-scan': { primary: HAIKU,  escalation: SONNET, triggers: ['low_confidence', 'failed_check', 'noisy_scan', 'ocr_vision_conflict', 'arabic_handwriting'] },
  'hs-suggestion':         { primary: SONNET, escalation: null,   triggers: none },
  'declaration-draft':     { primary: SONNET, escalation: null,   triggers: none },
  'invoice-line-match':    { primary: HAIKU,  escalation: SONNET, triggers: ['ambiguous_match'] },
  'alex-tool-choice':      { primary: HAIKU,  escalation: null,   triggers: none },
  'build-with-alex':       { primary: HAIKU,  escalation: null,   triggers: none },
  'partner-quote':         { primary: SONNET, escalation: null,   triggers: none }, // a quote is money; unchanged from before this table
};

/** The older per-task variables, kept working. [primary variable, escalation variable] */
const LEGACY: Partial<Record<Task, [string?, string?]>> = {
  'classify': ['LLM_CLASSIFY_MODEL'],
  'mail-sort': ['LLM_SORT_MODEL'],
  'status-mail': ['LLM_STATUS_MODEL'],
  'structure-digital': ['LLM_EXTRACT_MODEL'],
  'structure-scan': ['LLM_EXTRACT_MODEL', 'LLM_SECOND_READ_MODEL'],
  'vision-read': ['LLM_VISION_MODEL'],
  'supplier-invoice-scan': ['LLM_EXTRACT_MODEL', 'LLM_SECOND_READ_MODEL'],
  'alex-tool-choice': ['LLM_ALEX_MODEL'],
  'build-with-alex': ['LLM_ALEX_MODEL'],
  'partner-quote': ['LLM_QUOTE_MODEL'],
};

export class RoutingConfigError extends Error {}

const notOpus = (model: string, where: string, env: NodeJS.ProcessEnv) => {
  if (/opus/i.test(model) && env.LLM_ALLOW_OPUS !== '1') throw new RoutingConfigError(`${where} names ${model}: no Opus in the live pipeline (set LLM_ALLOW_OPUS=1 only for an eval).`);
  return model;
};

/** The route for a task, with overrides applied. Throws RoutingConfigError for bad JSON, an unknown task or an Opus model. */
export function routeFor(task: Task, env: NodeJS.ProcessEnv = process.env): Route {
  let r: Route = DEFAULT_ROUTES[task];
  const [p, e] = LEGACY[task] ?? [];
  if (p && env[p]) r = { ...r, primary: env[p]! };
  if (e && env[e]) r = { ...r, escalation: env[e]! };
  if (env.LLM_ROUTING) {
    let j: Record<string, { primary?: string; escalation?: string | null; triggers?: Trigger[] }>;
    try { j = JSON.parse(env.LLM_ROUTING); } catch { throw new RoutingConfigError('LLM_ROUTING must be JSON like {"structure-scan":{"escalation":"claude-sonnet-5-5"}}.'); }
    for (const k of Object.keys(j)) if (!(TASKS as readonly string[]).includes(k)) throw new RoutingConfigError(`LLM_ROUTING names an unknown task "${k}". Tasks: ${TASKS.join(', ')}.`);
    const o = j[task];
    if (o) {
      for (const t of o.triggers ?? []) if (!(TRIGGERS as readonly string[]).includes(t)) throw new RoutingConfigError(`LLM_ROUTING: unknown trigger "${t}" for ${task}.`);
      r = { primary: o.primary ?? r.primary, escalation: o.escalation === undefined ? r.escalation : o.escalation, triggers: o.triggers ?? r.triggers };
    }
  }
  notOpus(r.primary, `The primary model of ${task}`, env);
  if (r.escalation) notOpus(r.escalation, `The escalation model of ${task}`, env);
  return r;
}

export const primaryModel = (task: Task, env: NodeJS.ProcessEnv = process.env) => routeFor(task, env).primary;

/** The escalation model for this task when one of the reasons is a trigger the task lists; otherwise null (stay on the primary). */
export function escalationModel(task: Task, reasons: readonly Trigger[], env: NodeJS.ProcessEnv = process.env): { model: string; because: Trigger[] } | null {
  const r = routeFor(task, env);
  if (!r.escalation) return null;
  const because = reasons.filter((x) => r.triggers.includes(x));
  return because.length ? { model: r.escalation, because } : null;
}

/** Every route, resolved: what the ops screen and the eval report print. */
export const allRoutes = (env: NodeJS.ProcessEnv = process.env) => TASKS.map((t) => ({ task: t, ...routeFor(t, env) }));
