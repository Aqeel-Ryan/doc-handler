import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES, MODULES } from '@marsa/kernel';
import { CONTROLLERS } from '../src/app.module.ts';
import { openApiDocument } from '../src/openapi.ts';
import { routeCatalogue } from '../src/route-catalogue.ts';

const doc = openApiDocument(CONTROLLERS) as unknown as {
  paths: Record<string, Record<string, { operationId: string; tags: string[]; 'x-need': unknown; parameters?: Array<{ name: string }>; security?: unknown[]; requestBody?: unknown; responses: Record<string, unknown> }>>;
  components: { schemas: { Error: { required: string[]; properties: Record<string, unknown> } }; responses: Record<string, unknown> };
  tags: Array<{ name: string }>;
};
const routes = routeCatalogue(CONTROLLERS);
const ops = Object.entries(doc.paths).flatMap(([path, m]) => Object.entries(m).map(([method, op]) => ({ path, method, op })));

describe('the API description covers the routes the API serves', () => {
  it('lists every route, once, with a unique operation id (the old file listed about 26 of 400)', () => {
    expect(routes.length).toBeGreaterThan(350);
    expect(ops).toHaveLength(routes.length);
    expect(new Set(ops.map((o) => o.op.operationId)).size).toBe(ops.length);
    expect(new Set(routes.map((r) => `${r.method} ${r.path}`)).size).toBe(routes.length);   // no two routes share a method and path
  });
  it('writes Nest paths the OpenAPI way and declares each path parameter', () => {
    expect(doc.paths['/jobs/{id}/won']?.post).toBeDefined();
    for (const { path, op } of ops) {
      const names = [...path.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]);
      expect((op.parameters ?? []).map((p) => p.name)).toEqual(names);
      expect(path).not.toMatch(/:[a-z]/i);
    }
  });
  it('tags every operation with Core or a module, shows what it needs, and marks public routes as needing no sign-in', () => {
    const allowed = new Set(['core', ...MODULES]);
    for (const { op } of ops) { expect(op.tags).toHaveLength(1); expect(allowed.has(op.tags[0]!)).toBe(true); expect(op['x-need']).toBeDefined(); }
    expect(doc.paths['/health']!.get!.security).toEqual([]);
    expect(doc.paths['/openapi.json']!.get!['x-need']).toBe('public');
    expect(doc.paths['/jobs']!.get!.security).toBeUndefined();   // inherits the document's sign-in requirement
    expect(doc.tags.map((t) => t.name)).toEqual(['core', ...MODULES]);
  });
  it('keeps the request bodies that were written out by hand', () => {
    expect(doc.paths['/shipments']!.post!.requestBody).toBeDefined();
    expect(doc.paths['/documents/{id}/review']!.post!.requestBody).toBeDefined();
  });
  it('describes the one error shape, with error_code required, and refers to it from every operation', () => {
    expect(doc.components.schemas.Error.required).toContain('error_code');
    expect(Object.keys(doc.components.schemas.Error.properties)).toEqual(expect.arrayContaining(['statusCode', 'message', 'error_code', 'reason', 'code']));
    for (const { op } of ops) for (const code of ['400', '401', '403', '404']) expect(op.responses[code]).toEqual({ $ref: `#/components/responses/E${code}` });
    expect(Object.keys(ERROR_CODES).length).toBeGreaterThan(5);
  });
});
