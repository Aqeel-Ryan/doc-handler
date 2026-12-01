import { describe, expect, it } from 'vitest';
import { anthropicClient, hasCredentials, mapModelInUrl, modelMap, providerInfo, providerName, ProviderConfigError, vertexBaseURL } from '../src/index.ts';

describe('which provider: the direct API unless Vertex is asked for', () => {
  it('is Anthropic by default, and nothing about Vertex is read', () => {
    expect(providerName({})).toBe('anthropic');
    expect(providerName({ LLM_PROVIDER: '' })).toBe('anthropic');
    expect(providerInfo({})).toEqual({ provider: 'anthropic', endpoint: null, projectId: null, baseURL: null });
    expect(providerInfo({ VERTEX_PROJECT_ID: 'p', VERTEX_ENDPOINT: 'eu' }).provider).toBe('anthropic'); // set but not switched on
  });
  it('refuses a name it does not know', () => expect(() => providerName({ LLM_PROVIDER: 'openai' })).toThrow(ProviderConfigError));
  it('Vertex needs a project, and an endpoint that is global, eu, us or a region', () => {
    expect(() => providerInfo({ LLM_PROVIDER: 'vertex' })).toThrow(/VERTEX_PROJECT_ID/);
    expect(() => providerInfo({ LLM_PROVIDER: 'vertex', VERTEX_PROJECT_ID: 'p', VERTEX_ENDPOINT: 'mars' })).toThrow(/global, eu, us/);
    expect(providerInfo({ LLM_PROVIDER: 'vertex', VERTEX_PROJECT_ID: 'p' })).toMatchObject({ provider: 'vertex', endpoint: 'global', projectId: 'p' });
    expect(providerInfo({ LLM_PROVIDER: 'vertex', ANTHROPIC_VERTEX_PROJECT_ID: 'q', VERTEX_ENDPOINT: 'europe-west1' })).toMatchObject({ projectId: 'q', endpoint: 'europe-west1' });
  });
  it('the endpoint decides the host, as the SDK does', () => {
    expect(vertexBaseURL('global')).toBe('https://aiplatform.googleapis.com/v1');
    expect(vertexBaseURL('eu')).toBe('https://aiplatform.eu.rep.googleapis.com/v1');
    expect(vertexBaseURL('us')).toBe('https://aiplatform.us.rep.googleapis.com/v1');
    expect(vertexBaseURL('europe-west1')).toBe('https://europe-west1-aiplatform.googleapis.com/v1');
    const c = anthropicClient({ LLM_PROVIDER: 'vertex', VERTEX_PROJECT_ID: 'p', VERTEX_ENDPOINT: 'eu' }) as unknown as { baseURL: string; projectId: string; region: string };
    expect([c.baseURL, c.projectId, c.region]).toEqual(['https://aiplatform.eu.rep.googleapis.com/v1', 'p', 'eu']);
  });
  it('credentials: a key for the direct API, a project for Vertex', () => {
    expect(hasCredentials({})).toBe(false);
    expect(hasCredentials({ ANTHROPIC_API_KEY: 'k' })).toBe(true);
    expect(hasCredentials({ LLM_PROVIDER: 'vertex', ANTHROPIC_API_KEY: 'k' })).toBe(false); // a key does not make Vertex configured
    expect(hasCredentials({ LLM_PROVIDER: 'vertex', VERTEX_PROJECT_ID: 'p' })).toBe(true);
  });
  it('model names are mapped to the ids Vertex publishes, in the URL only', () => {
    const map = modelMap({ VERTEX_MODEL_MAP: '{"claude-haiku-5-5":"claude-haiku-5-5@20260101","bad":1}' });
    expect(map).toEqual({ 'claude-haiku-5-5': 'claude-haiku-5-5@20260101' });
    expect(mapModelInUrl('https://aiplatform.googleapis.com/v1/projects/p/locations/global/publishers/anthropic/models/claude-haiku-5-5:rawPredict', map)).toContain('/models/claude-haiku-5-5%4020260101:rawPredict');
    expect(mapModelInUrl('https://x/models/other-model:rawPredict', map)).toBe('https://x/models/other-model:rawPredict');
    expect(() => modelMap({ VERTEX_MODEL_MAP: 'nope' })).toThrow(/JSON/);
  });
});
