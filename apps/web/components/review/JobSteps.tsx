/** The four steps of a review that finishes the job. Shown in the progress header; the segmented item bar stays as it is. */
export type JobStep = 'values' | 'problems' | 'request' | 'summary';
export const JOB_STEPS: Array<{ id: JobStep; label: string }> = [
  { id: 'values', label: 'Confirm values' },
  { id: 'problems', label: 'Decide on problems' },
  { id: 'request', label: 'Send request' },
  { id: 'summary', label: 'Summary' },
];

export function JobSteps({ current, skipped = [] }: { current: JobStep; skipped?: JobStep[] }) {
  const at = JOB_STEPS.findIndex((s) => s.id === current);
  return (
    <ol className="job-steps" aria-label="Review steps">
      {JOB_STEPS.map((s, i) => {
        const state = s.id === current ? 'current' : skipped.includes(s.id) ? 'skipped' : i < at ? 'done' : 'todo';
        return (
          <li key={s.id} className={`job-step ${state}`} aria-current={state === 'current' ? 'step' : undefined}>
            <span className="job-n" aria-hidden>{state === 'done' ? '✓' : i + 1}</span>
            <span>{s.label}{state === 'done' ? <span className="visually-hidden"> (done)</span> : state === 'skipped' ? <span className="visually-hidden"> (not needed)</span> : null}</span>
          </li>
        );
      })}
    </ol>
  );
}
