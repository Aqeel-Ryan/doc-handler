/**
 * The step bar of a job: Enquiry, Quote, Booking, Documents, Tracking, Customs, Delivery, Invoice. A step that does not apply to this job (no customs for a job inside one country) is left out, not greyed.
 * Where the job is comes from the department that holds it and its stage (the stages did not change: this only names them for the person).
 */
export const STEP_KEYS = ['enquiry', 'quote', 'booking', 'documents', 'tracking', 'customs', 'delivery', 'invoice'] as const;
export type StepKey = (typeof STEP_KEYS)[number];
export interface StepJob { mode?: string | null; origin_country?: string | null; destination_country?: string | null; current_department: string; stage: string; status?: string | null }
export interface Step { key: StepKey; state: 'done' | 'current' | 'future' }

/** The step a job is on now. */
export function currentStep(j: Pick<StepJob, 'current_department' | 'stage'>): StepKey {
  switch (j.current_department) {
    case 'sales': return j.stage === 'booked' ? 'booking' : j.stage === 'enquiry' || j.stage === 'sourcing' ? 'enquiry' : 'quote';
    case 'documentation': return 'documents';
    case 'operations': return 'tracking';
    case 'customs': return 'customs';
    case 'transport': return 'delivery';
    case 'accounts': return 'invoice';
    default: return 'enquiry';
  }
}

/** Customs applies when the cargo crosses a border. With a country missing it is kept (nothing says otherwise). */
export function needsCustoms(j: Pick<StepJob, 'origin_country' | 'destination_country'>): boolean {
  const a = (j.origin_country ?? '').trim().toUpperCase(), b = (j.destination_country ?? '').trim().toUpperCase();
  return !(a && b && a === b);
}

/** The module each step belongs to. A step of a module the company does not license is not shown in the bar: it is one collapsed line (see OutsideSteps). */
export const STEP_MODULE: Record<StepKey, string> = { enquiry: 'sales', quote: 'sales', booking: 'sales', documents: 'ops_docs', tracking: 'ops_docs', customs: 'customs', delivery: 'transport', invoice: 'accounts' };

/** The steps shown for this job, in order, with what each one is: done (ticked, collapsed), current (open) or future (named in the bar only). With `modules`, only steps of licensed modules. */
export function jobSteps(j: StepJob, modules?: readonly string[]): Step[] {
  const now = currentStep(j);
  const licensed = (k: StepKey) => !modules || modules.includes(STEP_MODULE[k]);
  const keys = STEP_KEYS.filter((k) => (k !== 'customs' || needsCustoms(j) || now === 'customs') && licensed(k));
  // A job that is in a department the company does not license is shown at the next step it does license.
  const order = STEP_KEYS.indexOf(now);
  const at = keys.indexOf(keys.includes(now) ? now : keys.find((k) => STEP_KEYS.indexOf(k) > order) ?? keys.at(-1)!);
  const finished = j.status === 'done' || (j.current_department === 'accounts' && j.stage === 'paid');
  return keys.map((key, i) => ({ key, state: finished || i < at ? 'done' : i === at ? 'current' : 'future' }));
}
