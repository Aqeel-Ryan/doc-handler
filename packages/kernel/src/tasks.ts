import type { Declared, ModuleName } from './entitlements.ts';

/**
 * The cross-module task view (brief section 2.2 / 3). Not a new store: every task is a row someone else already owns (a problem, a review
 * item, a mail item, a job). This file is only the shape and the rules for which tab a task sits in and how they are ordered.
 */
export const TASK_TABS = ['needs_you', 'waiting', 'ready'] as const;
export type TaskTab = (typeof TASK_TABS)[number];
export const TASK_TAB_LABEL: Record<TaskTab, string> = { needs_you: 'Needs you', waiting: 'Waiting on others', ready: 'Ready to send' };

/**
 * The four segments of the Tasks screen. Review: documents or values waiting for a person to confirm or decide. Send: drafts waiting for a person's permission to go out (the ApprovalGate).
 * Errors: something failed (an extraction, a send, a mailbox, an import, a port nobody recognised). Other: everything else, including alerts.
 */
export const TASK_SEGMENTS = ['review', 'send', 'errors', 'other'] as const;
export type TaskSegment = (typeof TASK_SEGMENTS)[number];

export interface TaskItem {
  id: string;                       // "<source>:<uuid>", unique across sources
  source: 'finding' | 'review' | 'triage' | 'job' | 'task' | 'alert' | 'draft' | 'failure' | 'booking';
  /** Which segment of the Tasks screen the row is in (default: worked out from the source). */
  segment?: TaskSegment;
  /** Does it need the person to act? False for what is only waiting on others, an event that was just told, or something already read. The sidebar badge counts only these. */
  actionable?: boolean;
  /** An alert row: the alert as the Alerts page used to show it (kind, data, read state, whether the person may restore the shipment). */
  alert?: { id: string; kind: string; shipment_id: string | null; job_id: string | null; data: Record<string, unknown>; created_at: string; read_at: string | null; can_restore: boolean };
  /** A draft waiting for permission to send: what will go out, to whom, and the hash of exactly that text. */
  draft?: { id: string; job_id: string; kind: string; to: string[]; subject: string; body: string; content_hash: string };
  /** A failure: why, and (only where repeating it is safe) how to try again. */
  failure?: { reason: string; retry: { method: 'POST'; path: string } | null };
  /** Two sources disagree on a field of the job: both values with where each came from, settled in one click (keep A, keep B, or type the right one). */
  conflict?: { id: string; field: string; label: string; a: { value: string | null; source: string }; b: { value: string | null; source: string } };
  /** The module the row belongs to, or core (shown to every company). */
  module: Declared;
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

/** What needs action first; then overdue, nearest deadline, oldest. */
export function sortTasks(tasks: TaskItem[], now: Date): TaskItem[] {
  const t = now.getTime();
  const key = (x: TaskItem) => (x.deadline ? new Date(x.deadline).getTime() : Number.POSITIVE_INFINITY);
  return [...tasks].sort((a, b) =>
    Number(b.actionable ?? true) - Number(a.actionable ?? true)   // what was explicitly marked not-to-act-on (a told event, a read alert) goes after the rest
    || Number(b.source === 'alert') - Number(a.source === 'alert')   // something that just happened (a hold, a handed mail) before the routine items
    || TAB_ORDER[a.tab] - TAB_ORDER[b.tab]
    || Number(key(b) <= t) - Number(key(a) <= t)
    || key(a) - key(b)
    || (a.source === 'alert' && b.source === 'alert' ? new Date(b.since).getTime() - new Date(a.since).getTime()   // alerts: the newest first
      : new Date(a.since).getTime() - new Date(b.since).getTime())
    || a.id.localeCompare(b.id));
}

/** The segment a row is in: its own, else from its source. */
export const segmentOf = (t: Pick<TaskItem, 'source' | 'segment'>): TaskSegment =>
  t.segment ?? (t.source === 'finding' || t.source === 'review' ? 'review' : t.source === 'draft' || t.source === 'booking' ? 'send' : t.source === 'failure' ? 'errors' : 'other');
/** Needs action: not waiting on others, not an event that was only told, not already read. */
export const needsAction = (t: Pick<TaskItem, 'tab' | 'actionable'>): boolean => (t.actionable ?? t.tab !== 'waiting');

export interface SegmentCount { total: number; actionable: number; urgent: number }
const SOON_MS = 3 * 86_400_000;
/** Per segment: everything in it, what needs action, and what is urgent (a failure, a deadline within three days or overdue, a draft waiting). */
export function countBySegment(tasks: TaskItem[], now: Date): Record<TaskSegment, SegmentCount> {
  const out: Record<TaskSegment, SegmentCount> = { review: { total: 0, actionable: 0, urgent: 0 }, send: { total: 0, actionable: 0, urgent: 0 }, errors: { total: 0, actionable: 0, urgent: 0 }, other: { total: 0, actionable: 0, urgent: 0 } };
  for (const x of tasks) {
    const c = out[segmentOf(x)];
    c.total++;
    if (needsAction(x)) {
      c.actionable++;
      if (segmentOf(x) === 'errors' || segmentOf(x) === 'send' || (x.deadline && new Date(x.deadline).getTime() - now.getTime() < SOON_MS)) c.urgent++;
    }
  }
  return out;
}
/** The segment to open first: the one with the most urgent items; ties go to errors, then send, then review, then other. With nothing urgent, the one with the most items needing action; with nothing at all, other. */
export function defaultSegment(counts: Record<TaskSegment, SegmentCount>): TaskSegment {
  const order: TaskSegment[] = ['errors', 'send', 'review', 'other'];
  const best = (f: (c: SegmentCount) => number): TaskSegment | null => { let b: TaskSegment | null = null; for (const k of order) if (f(counts[k]) > (b ? f(counts[b]) : 0)) b = k; return b; };
  return best((c) => c.urgent) ?? best((c) => c.actionable) ?? best((c) => c.total) ?? 'other';
}

export function countByTab(tasks: TaskItem[]): Record<TaskTab, number> {
  const out: Record<TaskTab, number> = { needs_you: 0, waiting: 0, ready: 0 };
  for (const x of tasks) out[x.tab]++;
  return out;
}

/** Only modules the company has, and tasks the person is allowed to see (the database already filtered rows by visibility). */
export function entitledTasks(tasks: TaskItem[], modules: readonly ModuleName[]): TaskItem[] {
  return tasks.filter((x) => x.module === 'core' || modules.includes(x.module));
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
