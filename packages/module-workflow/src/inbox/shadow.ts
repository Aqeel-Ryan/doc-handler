import type { Tx } from '@marsa/db';
import { INTENTS, PRIORITIES, type Intent, type MailFacts, type Priority, type Sorted } from './intent.ts';
import type { JsonReader } from '../sales/ports.ts';

/**
 * Shadow mode (company policy ai_sorting_mode = 'shadow', the default): a model sorts the same mail and what it would have chosen is logged beside what
 * the rules chose, for an agreement report. It changes nothing. Only the owner switching the policy to 'active' lets the model's kind be used.
 */
export interface AiSort { intent: Intent; priority: Priority; model: string }
export type MailSorter = (m: MailFacts) => Promise<AiSort | null>;

const SCHEMA = { type: 'object', additionalProperties: false, required: ['intent', 'priority'], properties: { intent: { type: 'string', enum: [...INTENTS] }, priority: { type: 'string', enum: [...PRIORITIES] } } };

/** The task the sorter asks a model (one mail), exposed so a batch run can prepare many. */
export const sorterTask = (m: Parameters<MailSorter>[0]): Parameters<JsonReader['readJson']>[0] => ({
      name: 'sort_mail',
      instructions: `Sort this email received by a freight forwarder into exactly one intent: ${INTENTS.join(', ')}. pre_alert = a pre-alert about incoming cargo; booking_request; rate_request = asks for a price; status_enquiry = asks where a shipment is; bl_instruction = instructions for a bill of lading; booking_confirmation; complaint; document_delivery = sends documents; internal = from a colleague; not_shipment = anything else. Priority: urgent only if it needs action today or is a complaint, low for automatic or internal mail, else normal. Answer with JSON only.`,
      schema: SCHEMA, text: `Subject: ${m.subject}\nFrom: ${m.from ?? ''}\nAttachments: ${(m.attachmentNames ?? []).join(', ')}\n\n${m.body.slice(0, 2500)}`,
});

/** A sorter backed by the same JSON reader the Sales flow uses. A bad or missing answer is null (nothing is logged for it). */
export function readerSorter(reader: JsonReader): MailSorter {
  return async (m) => {
    const out = (await reader.readJson(sorterTask(m)).catch(() => null)) as { intent?: string; priority?: string } | null;
    if (!out || !(INTENTS as readonly string[]).includes(out.intent ?? '') || !(PRIORITIES as readonly string[]).includes(out.priority ?? '')) return null;
    return { intent: out.intent as Intent, priority: out.priority as Priority, model: reader.id };
  };
}

export async function logShadow(tx: Tx, mailHash: string, rule: Sorted, ai: AiSort): Promise<void> {
  await tx.query(
    `INSERT INTO mail_sort_shadow (tenant_id, mail_hash, rule_intent, rule_priority, ai_intent, ai_priority, agree_intent, model) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT DO NOTHING`, [mailHash, rule.intent, rule.priority, ai.intent, ai.priority, rule.intent === ai.intent, ai.model]);
}

export interface Agreement { total: number; agree: number; rate: number | null; byIntent: Array<{ intent: string; rules: number; agree: number }>; disagreements: Array<{ rule: string; ai: string; n: number }> }

/** How often the model and the rules chose the same kind of mail over the last `days` days (default 30). Null rate when nothing has been logged. */
export async function agreementReport(tx: Tx, days = 30): Promise<Agreement> {
  const rows = (await tx.query(
    `SELECT rule_intent, ai_intent, agree_intent, count(*)::int AS n FROM mail_sort_shadow WHERE created_at > now() - make_interval(days => $1) GROUP BY 1, 2, 3`, [days])).rows;
  const total = rows.reduce((a, r) => a + r.n, 0);
  const agree = rows.filter((r) => r.agree_intent).reduce((a, r) => a + r.n, 0);
  const by = new Map<string, { rules: number; agree: number }>();
  for (const r of rows) { const e = by.get(r.rule_intent) ?? { rules: 0, agree: 0 }; e.rules += r.n; if (r.agree_intent) e.agree += r.n; by.set(r.rule_intent, e); }
  return {
    total, agree, rate: total ? agree / total : null,
    byIntent: [...by].map(([intent, v]) => ({ intent, ...v })).sort((a, b) => b.rules - a.rules),
    disagreements: rows.filter((r) => !r.agree_intent).map((r) => ({ rule: r.rule_intent, ai: r.ai_intent, n: r.n })).sort((a, b) => b.n - a.n).slice(0, 10),
  };
}
