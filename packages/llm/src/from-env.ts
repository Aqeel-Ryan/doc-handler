import type { Db } from '@spot/db';
import { llmModeOf } from '@spot/kernel';
import type { JsonReader } from '@spot/kernel';
import { ClaudeJsonReader } from './claude-json.ts';
import { installUsageSink } from './usage.ts';

/**
 * The reader the product uses. Replay mode (the default): a reader that answers from cassettes only. live, record, fill, fallback: a reader when ANTHROPIC_API_KEY is set,
 * else null (no model: the rules read everything). Given a db, the usage sink is installed on it, so every call is logged.
 */
export function jsonReaderFromEnv(db?: Db, env: NodeJS.ProcessEnv = process.env): JsonReader | null {
  if (db) installUsageSink(db);
  const mode = llmModeOf(env);
  // Outside the tests, replay means "no model": a mail with no recording must not throw in the middle of intake, the rules read it. The tests ask for a replay reader on purpose.
  if (mode === 'replay' && env.NODE_ENV !== 'test') return null;
  if (mode !== 'replay' && !env.ANTHROPIC_API_KEY) return null;
  return new ClaudeJsonReader({ mode, env });
}
