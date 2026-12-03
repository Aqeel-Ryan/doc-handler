import type { z } from 'zod';
import { invalid } from './errors.ts';

/** Validates a request body; 400 with a plain message naming the first problem. */
export function parse<T extends z.ZodTypeAny>(schema: T, body: unknown, message?: string): z.infer<T> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    const i = r.error.issues[0];
    throw invalid(message ?? `${i?.path.join('.') || 'request'}: ${i?.message ?? 'not valid'}`);
  }
  return r.data;
}
