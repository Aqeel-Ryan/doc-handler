import type { ModuleName } from './entitlements.ts';

/**
 * The cross-module task view (brief section 2.2 / 3). Not a new store: every task is a row someone else already owns (a problem, a review
 * item, a mail item, a job). This file is only the shape and the rules for which tab a task sits in and how they are ordered.
 */
export const TASK_TABS = ['needs_you', 'waiting', 'ready'] as const;
export type TaskTab = (typeof TASK_TABS)[number];
export const TASK_TAB_LABEL: Record<TaskTab, string> = { needs_you: 'Needs you', waiting: 'Waiting on others', ready: 'Ready to send' };

export interface TaskItem {
  id: string;                       // "<source>:<uuid>", unique across sources
  source: 'finding' | 'review' | 'triage' | 'job' | 'task';
  module: ModuleName;
  tab: TaskTab;
  reference: string;                // shipment or job reference
  client: string | null;
  title: string;                    // what to do, specific
  explanation: string;              // one line, with the real values where known
  route: { origin: string | null; destination: string | null } | null;
  /** Always set. `explicit` is false when it is the default (nobody was chosen by hand). */
  owner: { user_id: string; name: string; explicit: boolean };
  since: string;                    // ISO time the task appeared
  deadline: string | null;
  href: string;
}

const TAB_ORDER: Record<TaskTab, number> = { needs_you: 0, waiting: 1, ready: 2 };

/** Overdue first, then nearest deadline, then oldest. */
export function sortTasks(tasks: TaskItem[], now: Date): TaskItem[] {
  const t = now.getTime();
  const key = (x: TaskItem) => (x.deadline ? new Date(x.deadline).getTime() : Number.POSITIVE_INFINITY);
  return [...tasks].sort((a, b) =>
    TAB_ORDER[a.tab] - TAB_ORDER[b.tab]
    || Number(key(b) <= t) - Number(key(a) <= t)
    || key(a) - key(b)
    || new Date(a.since).getTime() - new Date(b.since).getTime()
    || a.id.localeCompare(b.id));
}

export function countByTab(tasks: TaskItem[]): Record<TaskTab, number> {
  const out: Record<TaskTab, number> = { needs_you: 0, waiting: 0, ready: 0 };
  for (const x of tasks) out[x.tab]++;
  return out;
}

/** Only modules the company has, and tasks the person is allowed to see (the database already filtered rows by visibility). */
export function entitledTasks(tasks: TaskItem[], modules: readonly ModuleName[]): TaskItem[] {
  return tasks.filter((x) => modules.includes(x.module));
}

/**
 * Who owns a task: the first candidate who is an active person. Candidates come most specific first (an explicit assignee, the shipment's operations
 * owner, the job's assignee, the shipment's first participant, the company Owner), so a task never shows without an owner and a deactivated
 * person's tasks fall to the next one.
 */
export function pickOwner(candidates: ReadonlyArray<string | null | undefined>, active: ReadonlyMap<string, string>): { user_id: string; name: string; explicit: boolean } | null {
  for (let i = 0; i < candidates.length; i++) {
    const id = candidates[i];
    if (id && active.has(id)) return { user_id: id, name: active.get(id)!, explicit: i === 0 };
  }
  return null;
}
