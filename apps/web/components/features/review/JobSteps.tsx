'use client';
import { T, useTr, TD } from '@/components/T';
import { uiText } from '@/lib/tr';
/** The four steps of a review that finishes the job. Shown in the progress header; the segmented item bar stays as it is. */
export type JobStep = 'values' | 'problems' | 'request' | 'summary';
export const JOB_STEPS: Array<{ id: JobStep; label: string }> = [
  { id: 'values', label: uiText('Confirm values') },
  { id: 'problems', label: uiText('Decide on problems') },
  { id: 'request', label: uiText('Send request') },
  { id: 'summary', label: uiText('Summary') },
];

export function JobSteps({ current, skipped = [] }: { current: JobStep; skipped?: JobStep[] }) {
  const tr = useTr();
  const at = JOB_STEPS.findIndex((s) => s.id === current);
  return (
    <ol className="job-steps review-steps" aria-label={tr('Review steps')}>
      {JOB_STEPS.map((s, i) => {
        const state = s.id === current ? 'current' : skipped.includes(s.id) ? 'skipped' : i < at ? 'done' : 'todo';
        return (
          <li key={s.id} className={`job-step ${state}`} aria-current={state === 'current' ? 'step' : undefined}>
            <span className="job-n" aria-hidden>{state === 'done' ? '✓' : i + 1}</span>
            <span><TD>{s.label}</TD>{state === 'done' ? <span className="visually-hidden"> <T>(done)</T></span> : state === 'skipped' ? <span className="visually-hidden"> <T>(not needed)</T></span> : null}</span>
          </li>
        );
      })}
    </ol>
  );
}
