import type { JsonTask } from '@spot/kernel';
import { createGateway, type DictionarySource } from './gateway.ts';
import { HAIKU, isTask, modelFor } from './routing.ts';
import { readCassette } from './cassette.ts';
import { cassetteDir } from './cassette.ts';
import type { MessagesCreate } from './raw/claude-json.ts';

/**
 * '@spot/llm/record': what the recording scripts need, and nothing the product uses. The real client and the spending cap are handed to the gateway (createGateway), so a
 * recording is made through the name shield like every other call: the cassette holds the shielded question's answer, with placeholders, never a name.
 */
export { anthropicClient, type MessagesCreate } from './raw/claude-json.ts';
export { cappedClient, CapReached, emptyCapStats, ProviderStopped, refusalOf, type CapStats } from './raw/capped.ts';

/**
 * Records one cassette by calling the live model, on purpose. Refused unless SPOT_RECORD=1 and ANTHROPIC_API_KEY are set (or a client is given, as the tests do with a fake).
 * Needs a usage sink like any call, and the dictionary the text is shielded with (the fixture dictionary for synthetic text). Returns the file and the restored answer;
 * throws when the model failed or gave nothing usable, so a bad answer is never written.
 */
export async function recordCassette(task: JsonTask, o: { dictionary: DictionarySource; env?: NodeJS.ProcessEnv; dir?: string; model?: string; client?: MessagesCreate }): Promise<{ file: string; answer: unknown }> {
  const env = o.env ?? process.env;
  if (!o.client && (env.SPOT_RECORD !== '1' || !env.ANTHROPIC_API_KEY)) throw new Error('Recording calls the live model: set SPOT_RECORD=1 and ANTHROPIC_API_KEY, and run it by hand.');
  const dir = o.dir ?? cassetteDir(env);
  const model = o.model ?? (isTask(task.name) ? modelFor(task.name, env) : HAIKU);
  const reader = createGateway({ mode: 'record', model, dir, env, client: o.client, dictionary: o.dictionary });
  const answer = await reader.readJson(task);
  const file = await reader.cassetteFileOf(task);
  if (answer === null || !file || !readCassette(file)) throw new Error(`Nothing recorded for task "${task.name}": the model failed, refused or did not answer in JSON, or the name shield refused the text.`);
  return { file, answer };
}
