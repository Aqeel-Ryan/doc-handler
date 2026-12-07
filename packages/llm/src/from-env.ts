import type { Db } from '@spot/db';
import { llmModeOf } from '@spot/kernel';
import { createGateway, noDictionary, type ShieldedReader } from './gateway.ts';
import { dbDictionarySource } from './shield/db-source.ts';
import { installUsageSink } from './usage.ts';

/**
 * The reader the product uses: always the name-shield gateway (decision 28), with each company's dictionary loaded from the database (dbDictionarySource).
 * Replay mode (the default): a reader that answers from cassettes only. live, record, fill, fallback: a reader when ANTHROPIC_API_KEY is set, else null (no model: the rules read
 * everything). Given a db, the usage sink is installed on it, so every call is logged. Without a db there is no dictionary, so every call is refused (fail closed).
 */
export function jsonReaderFromEnv(db?: Db, env: NodeJS.ProcessEnv = process.env): ShieldedReader | null {
  if (db) installUsageSink(db);
  const mode = llmModeOf(env);
  // Outside the tests, replay means "no model": a mail with no recording must not throw in the middle of intake, the rules read it. The tests ask for a replay reader on purpose.
  if (mode === 'replay' && env.NODE_ENV !== 'test') return null;
  if (mode !== 'replay' && !env.ANTHROPIC_API_KEY) return null;
  return createGateway({ mode, env, dictionary: db ? dbDictionarySource(db) : noDictionary });
}
