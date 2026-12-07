// The model reader is reached only through the name-shield gateway (decision 28): createGateway, or jsonReaderFromEnv for the product. The raw reader and the Anthropic client are
// not exported (raw/); the recording scripts take the client and the cap from '@spot/llm/record'.
export { createGateway, fixedDictionary, noDictionary, ShieldedReader, ShieldRefused, type DictionarySource, type GatewayOptions, type RefusalReason, type ShieldStats } from './gateway.ts';
export { dbDictionarySource, loadDictionaryRecords, type DbDictionaryOptions } from './shield/db-source.ts';
export { buildDictionary, EMPTY_DICTIONARY, MAX_DICTIONARY_KEYS, ShieldDictionaryError, type Dictionary, type DictionaryRecords, type NameClass } from './shield/dictionary.ts';
export { ALL_RULES, shieldText, type Shielded, type ShieldClass, type ShieldRule } from './shield/shield.ts';
export { restoreDeep, restoreString, type Restored } from './shield/restore.ts';
export { foldKey, foldToken } from './shield/fold.ts';
export type { ClaudeJsonReaderOptions, MessagesCreate } from './raw/claude-json.ts';
export { jsonReaderFromEnv } from './from-env.ts';
export { CASSETTE_DIR, cassetteDir, cassetteFile, cassetteKey, CassetteMissing, readCassette, writeCassette, type Cassette } from './cassette.ts';
export { costOf, priceFor, DEFAULT_PRICES, type Price, type Tokens } from './prices.ts';
export { HAIKU, SONNET, TASKS, allRoutes, isTask, modelFor, RoutingConfigError, type Task } from './routing.ts';
export { samplingParams } from './sampling.ts';
export { MAX_OPTIONAL_FIELDS, optionalFieldCount } from './schema.ts';
export { currentTenant, hasUsageSink, installUsageSink, recordUsage, runWithUsage, setUsageSink, UsageSinkMissing, type UsageEntry, type UsageSink } from './usage.ts';
