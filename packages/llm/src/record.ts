import type { JsonTask } from '@spot/kernel';
import { ClaudeJsonReader, type MessagesCreate } from './claude-json.ts';
import { cassetteDir, cassetteFile, readCassette } from './cassette.ts';
import { HAIKU, isTask, modelFor } from './routing.ts';

/**
 * Records one cassette by calling the live model, on purpose. Refused unless SPOT_RECORD=1 and ANTHROPIC_API_KEY are set (or a client is given, as the tests do with a fake).
 * Needs a usage sink like any call. Returns the file and the answer; throws when the model failed or gave nothing usable, so a bad answer is never written.
 */
export async function recordCassette(task: JsonTask, o: { env?: NodeJS.ProcessEnv; dir?: string; model?: string; client?: MessagesCreate } = {}): Promise<{ file: string; answer: unknown }> {
  const env = o.env ?? process.env;
  if (!o.client && (env.SPOT_RECORD !== '1' || !env.ANTHROPIC_API_KEY)) throw new Error('Recording calls the live model: set SPOT_RECORD=1 and ANTHROPIC_API_KEY, and run it by hand.');
  const dir = o.dir ?? cassetteDir(env);
  const model = o.model ?? (isTask(task.name) ? modelFor(task.name, env) : HAIKU);
  const reader = new ClaudeJsonReader({ mode: 'record', model, dir, env, client: o.client });
  const answer = await reader.readJson(task);
  const file = cassetteFile(dir, model, task);
  if (answer === null || !readCassette(file)) throw new Error(`Nothing recorded for task "${task.name}": the model failed, refused or did not answer in JSON.`);
  return { file, answer };
}
