'use client';
import type { Refusal as RefusalState } from '@/lib/check';

/** The server's refusal of ONE answer, shown beside that answer (the API names it in `error.params.answer`), in the reader's language. */
export function Refusal({ answer, refusal }: { answer: string; refusal: RefusalState | null }) {
  if (!refusal || refusal.answer !== answer) return null;
  return <p className="form-error" role="alert" data-testid={`refusal-${answer}`} style={{ margin: '8px 0 0' }}>{refusal.text}</p>;
}
