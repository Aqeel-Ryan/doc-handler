import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { JsonTask } from '@spot/kernel';

/**
 * Cassettes: one recorded answer per (task name, model, instructions, text, schema), as a JSON file named `<task>-<key>.json`.
 * Changing any of the five makes the recording miss. Synthetic text only: the folder is committed.
 */
export const CASSETTE_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../fixtures/llm-cassettes');
export const cassetteDir = (env: NodeJS.ProcessEnv = process.env): string => env.LLM_CASSETTE_DIR?.trim() || CASSETTE_DIR;

export interface Cassette { task: string; model: string; recorded_at: string; input_tokens?: number; output_tokens?: number; answer: unknown }

export class CassetteMissing extends Error {
  constructor(readonly file: string, readonly task: string, readonly model: string) {
    super(`No recorded cassette for task "${task}" (model ${model}): expected ${file}. Replay never calls a model. Record it on purpose with SPOT_RECORD=1 ANTHROPIC_API_KEY=... pnpm tsx tools/scripts/record-cassettes.ts, or change the test text back.`);
  }
}

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
/** Text-only tasks keep exactly the key they always had; images and documents add the sha256 of their bytes (a changed image is a new cassette). */
export function cassetteKey(model: string, t: Pick<JsonTask, 'name' | 'instructions' | 'text' | 'schema' | 'images' | 'documents'>): string {
  const parts: unknown[] = [t.name, model, t.instructions, t.text, t.schema];
  const files = [...(t.images ?? []).map((i) => `${i.mediaType}:${sha(i.data)}`), ...(t.documents ?? []).map((d) => `${d.mediaType}:${sha(d.data)}`)];
  if (files.length) parts.push(files);
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
}
export const cassetteFile = (dir: string, model: string, t: JsonTask): string => path.join(dir, `${t.name.replace(/[^A-Za-z0-9_-]/g, '_')}-${cassetteKey(model, t)}.json`);

export function readCassette(file: string): Cassette | null {
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Cassette;
}

export function writeCassette(file: string, c: Omit<Cassette, 'recorded_at'>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ ...c, recorded_at: new Date().toISOString() }, null, 2)}\n`);
}
