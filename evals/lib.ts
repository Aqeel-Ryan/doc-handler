// Shared pieces of the evals. An eval replays recordings (cassettes) and the rules; it never calls a model and never touches the network or a database.
import type { JsonReader, JsonTask } from '../packages/kernel/src/index.ts';
import { ClaudeJsonReader, setUsageSink } from '../packages/llm/src/index.ts';

export interface EvalResult {
  /** Cases (or fields) that came out right, and how many there were. Score = passed / total. */
  passed: number; total: number;
  /** A hard floor on `passed` (a pinned blind-set limit). Under it the eval FAILS whatever the baseline says. */
  limit?: number;
  /** Short facts for the table (cases skipped for want of a recording, and so on). */
  note?: string;
}
export interface Eval { name: string; task: string; what: string; run(): Promise<EvalResult> }

/** Replay-only: no key, no network. A missing cassette throws (counted by the eval as a failed case, never as a live call). */
export function replayReader(): { reader: ClaudeJsonReader; spy: JsonReader & { tasks: Set<string>; reset(): void } } {
  setUsageSink(() => undefined);
  const reader = new ClaudeJsonReader({ mode: 'replay', client: { beta: { messages: { create: async () => { throw new Error('an eval never calls a model'); } } } } as never });
  const tasks = new Set<string>();
  const spy = { id: 'replay', tasks, reset: () => tasks.clear(), get failures() { return reader.failures; }, readJson: async (t: JsonTask) => { tasks.add(t.name); return reader.readJson(t); } };
  return { reader, spy: spy as never };
}

export const pct = (e: EvalResult): number => (e.total === 0 ? 1 : e.passed / e.total);
export const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
