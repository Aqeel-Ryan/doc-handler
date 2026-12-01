import Anthropic from '@anthropic-ai/sdk';
import { AnthropicVertex } from '@anthropic-ai/vertex-sdk';
import { usageFetch } from './usage.ts';

/**
 * Where Claude is called from: Anthropic's own API (the default, unchanged) or Google Vertex AI (Anthropic's Vertex SDK), chosen by LLM_PROVIDER.
 * OFF unless LLM_PROVIDER=vertex. Everything above this (extraction, classification, vision, the Sales and sorter readers) takes an Anthropic-shaped client, so
 * the same code and the same recorded cassettes (keyed by the model name MARSA uses, not by the provider) serve both.
 *
 *   LLM_PROVIDER=vertex
 *   VERTEX_PROJECT_ID=<google cloud project>           (also read from ANTHROPIC_VERTEX_PROJECT_ID)
 *   VERTEX_ENDPOINT=global | eu | us | <a region such as europe-west1>      default: global
 *   VERTEX_MODEL_MAP={"claude-haiku-5-5":"<id Vertex publishes>"}            optional; ids not listed are sent as they are
 *   Credentials: Google Application Default Credentials (a service account on Cloud Run).
 * Which endpoint means what, and what a customer can be told: docs/records/DATA-RESIDENCY.md.
 */
export type LlmProviderName = 'anthropic' | 'vertex';
export interface ProviderInfo { provider: LlmProviderName; endpoint: string | null; projectId: string | null; baseURL: string | null }

export class ProviderConfigError extends Error {}

export function providerName(env: NodeJS.ProcessEnv = process.env): LlmProviderName {
  const p = (env.LLM_PROVIDER ?? 'anthropic').trim().toLowerCase();
  if (p === 'anthropic' || p === '') return 'anthropic';
  if (p === 'vertex') return 'vertex';
  throw new ProviderConfigError(`LLM_PROVIDER must be "anthropic" or "vertex", not "${p}".`);
}

/** The base URL the Vertex SDK uses for an endpoint (read from the SDK's own rules, version 1.1.3). */
export function vertexBaseURL(endpoint: string): string {
  if (endpoint === 'global') return 'https://aiplatform.googleapis.com/v1';
  if (endpoint === 'us') return 'https://aiplatform.us.rep.googleapis.com/v1';
  if (endpoint === 'eu') return 'https://aiplatform.eu.rep.googleapis.com/v1';
  return `https://${endpoint}-aiplatform.googleapis.com/v1`;
}

export function providerInfo(env: NodeJS.ProcessEnv = process.env): ProviderInfo {
  if (providerName(env) === 'anthropic') return { provider: 'anthropic', endpoint: null, projectId: null, baseURL: null };
  const endpoint = (env.VERTEX_ENDPOINT ?? 'global').trim().toLowerCase();
  if (!/^(global|eu|us|[a-z]+-[a-z]+\d+)$/.test(endpoint)) throw new ProviderConfigError(`VERTEX_ENDPOINT must be global, eu, us or a region like europe-west1, not "${endpoint}".`);
  const projectId = env.VERTEX_PROJECT_ID ?? env.ANTHROPIC_VERTEX_PROJECT_ID ?? null;
  if (!projectId) throw new ProviderConfigError('LLM_PROVIDER=vertex needs VERTEX_PROJECT_ID (your Google Cloud project).');
  return { provider: 'vertex', endpoint, projectId, baseURL: vertexBaseURL(endpoint) };
}

/** True when a model call can be made: a key for Anthropic's API, or a configured Vertex project. */
export function hasCredentials(env: NodeJS.ProcessEnv = process.env): boolean {
  if (providerName(env) === 'vertex') { try { providerInfo(env); return true; } catch { return false; } }
  return !!env.ANTHROPIC_API_KEY;
}

export function modelMap(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  if (!env.VERTEX_MODEL_MAP) return {};
  try { const m = JSON.parse(env.VERTEX_MODEL_MAP) as Record<string, unknown>; return Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v === 'string')) as Record<string, string>; }
  catch { throw new ProviderConfigError('VERTEX_MODEL_MAP must be JSON like {"claude-haiku-5-5":"<id Vertex publishes>"}.'); }
}

/** Vertex puts the model in the URL (…/models/<id>:rawPredict). MARSA's model names are mapped to Vertex's ids there, so nothing else needs to know. */
export function mapModelInUrl(url: string, map: Record<string, string>): string {
  return url.replace(/\/models\/([^/:]+)(:)/, (m, id: string, colon: string) => (map[id] ? `/models/${encodeURIComponent(map[id]!)}${colon}` : m));
}

/** The client every model class uses when it is not given one. Anthropic's API unless LLM_PROVIDER=vertex. */
export function anthropicClient(env: NodeJS.ProcessEnv = process.env, baseFetch: typeof fetch = fetch): Anthropic {
  const info = providerInfo(env);
  if (info.provider === 'anthropic') return new Anthropic({ fetch: usageFetch(baseFetch, env) });
  const map = modelMap(env);
  const fetchWithMap: typeof fetch = (input, init) => baseFetch(typeof input === 'string' ? mapModelInUrl(input, map) : input instanceof URL ? new URL(mapModelInUrl(input.toString(), map)) : input, init);
  const client = new AnthropicVertex({ projectId: info.projectId!, region: info.endpoint!, fetch: usageFetch(fetchWithMap, env) });
  // The SDK starts loading Google credentials as soon as the client is made. With none (a unit test, a mis-set machine) that promise rejects with nobody waiting for it and the
  // process reports an unhandled rejection at a random moment. The first real request awaits the same promise and still fails with the real error; only the stray report is silenced.
  (client as unknown as { _authClientPromise?: Promise<unknown> })._authClientPromise?.catch(() => undefined);
  return client as unknown as Anthropic;
}
