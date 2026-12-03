import type { JsonReader } from '../../packages/kernel/src/index.ts';
import { readCustomerAnswer, type AnswerRead } from '../../packages/answers/src/index.ts';
import { TODAY, type AnswerCase } from './types.ts';

export interface Key { intent: string; plainYes: boolean; readBy: string; modelAsked: boolean; modelFailed: boolean; values: Record<string, unknown>; dropped: string[] }
export const keyOf = (r: AnswerRead): Key => ({ intent: r.intent, plainYes: r.plainYes, readBy: r.readBy, modelAsked: r.modelAsked, modelFailed: r.modelFailed, values: r.values as Record<string, unknown>, dropped: r.dropped });
/** The product's own path: the rules, then the model only when the rules cannot decide. */
export const runCase = async (c: AnswerCase, reader: JsonReader | null): Promise<AnswerRead> => readCustomerAnswer({ subject: c.subject, body: c.body }, { reader, today: TODAY });
