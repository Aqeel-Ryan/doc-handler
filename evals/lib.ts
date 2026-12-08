// Shared pieces of the evals. An eval replays recordings (cassettes) and the rules; it never calls a model and never touches the network or a database.
import path from 'node:path';
import type { JsonReader, JsonTask } from '../packages/kernel/src/index.ts';
import { setUsageSink } from '../packages/llm/src/index.ts';
import { pendingReader, type PendingReader } from '../fixtures/shield/reader.ts';

export interface EvalResult {
  /** Cases (or fields) that came out right, and how many there were. Score = passed / total. */
  passed: number; total: number;
  /** A hard floor on `passed` (a pinned blind-set limit). Under it the eval FAILS whatever the baseline says. */
  limit?: number;
  /** Short facts for the table (cases skipped for want of a recording, and so on). */
  note?: string;
}
export interface Eval { name: string; task: string; what: string; run(): Promise<EvalResult> }

/**
 * Replay-only: no key, no network. Every call goes through the name-shield gateway with the FIXTURE dictionary (fixtures/shield), so the cassette asked for is the one keyed
 * on the SHIELDED text (decision 28). A missing cassette throws and is counted (`missing`): the eval leaves that case out of its total as "pending re-record" and says so in
 * its note, never scoring it as wrong and never calling a model.
 */
export function replayReader(): { reader: PendingReader; spy: JsonReader & { tasks: Set<string>; reset(): void; readonly missing: number } } {
  setUsageSink(() => undefined);
  // round 4.1: the local OCR of the synthetic images replays from fixtures/ocr-replay (written once, committed), as the model's answers replay from cassettes
  process.env.SPOT_OCR_REPLAY_DIR ??= path.resolve(import.meta.dirname, '../fixtures/ocr-replay');
  const reader = pendingReader();
  const tasks = new Set<string>();
  const spy = { id: 'replay', tasks, reset: () => { tasks.clear(); reader.reset(); }, get missing() { return reader.missing; }, get failures() { return reader.failures; }, readJson: async (t: JsonTask) => { tasks.add(t.name); return reader.readJson(t); } };
  return { reader, spy: spy as never };
}

/** The note of an eval with cases pending re-record (no cassette for the shielded text yet). */
export const pendingNote = (pending: number, extra?: string): string | undefined => [pending ? `${pending} pending re-record` : '', extra ?? ''].filter(Boolean).join('; ') || undefined;

export const pct = (e: EvalResult): number => (e.total === 0 ? 1 : e.passed / e.total);
export const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
