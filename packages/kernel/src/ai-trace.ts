import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * What a model call leaves behind for the AI decision trail (docs/guides/ai-decision-trail.md). A provider notes each call it makes (or replays) here; the code that turns the answer into a
 * suggestion for a person collects them with `withAiTrace` and stores them with the suggestion. Nothing here touches the database.
 */
export interface AiCall {
  /** what the call was (the task name the usage log carries) */
  label: string;
  model: string | null;
  promptVersion: string | null;
  /** the recording (cassette) the answer came from, when one was used */
  recordingId: string | null;
  /** the llm_usage rows this call wrote (none when it was a replay) */
  usageIds: number[];
}
interface Store { calls: AiCall[]; usageIds?: number[] }
const als = new AsyncLocalStorage<Store>();

/** Runs `fn` and returns its result with every model call made inside it, in order. */
export async function withAiTrace<T>(fn: () => Promise<T>): Promise<{ result: T; calls: AiCall[] }> {
  const store: Store = { calls: [] };
  const result = await als.run(store, fn);
  return { result, calls: store.calls };
}
/** A provider notes one call. A no-op outside withAiTrace. */
export function noteAiCall(c: AiCall): void { als.getStore()?.calls.push(c); }

/** Collects the llm_usage ids written inside `fn` (the usage sink reports each with noteUsageId). */
export async function collectUsageIds<T>(fn: () => Promise<T>): Promise<{ result: T; usageIds: number[] }> {
  const outer = als.getStore();
  const store: Store = { calls: outer?.calls ?? [], usageIds: [] };
  const result = await als.run(store, fn);
  return { result, usageIds: store.usageIds! };
}
export function noteUsageId(id: number): void { als.getStore()?.usageIds?.push(id); }
