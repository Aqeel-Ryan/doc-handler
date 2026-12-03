export type AnswerErrorCode = 'not_found' | 'conflict' | 'invalid' | 'needs_person';
/** A refusal in plain words. `needs_person` carries the field and the places to choose from. */
export class AnswerError extends Error {
  constructor(readonly code: AnswerErrorCode, message: string, readonly detail?: Record<string, unknown>) { super(message); }
}
