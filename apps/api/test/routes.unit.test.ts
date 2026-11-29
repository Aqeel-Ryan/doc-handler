import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { CONTROLLERS } from '../src/app.module.ts';
import { MODULES } from '@marsa/kernel';
import { MODULE_KEY, MODULES_ANY_KEY } from '../src/common/module.guard.ts';
import { NEED_KEY } from '../src/common/permission.guard.ts';

// Nest's own metadata keys (@nestjs/common/constants).
const PATH_METADATA = 'path';
const METHOD_METADATA = 'method';

describe('every API route declares what it needs', () => {
  const routes = CONTROLLERS.flatMap((C) => {
    const base = Reflect.getMetadata(PATH_METADATA, C) ?? '';
    const classNeed = Reflect.getMetadata(NEED_KEY, C);
    return Object.getOwnPropertyNames(C.prototype).filter((k) => k !== 'constructor').flatMap((k) => {
      const h = (C.prototype as unknown as Record<string, object>)[k]!;
      const path = Reflect.getMetadata(PATH_METADATA, h);
      if (path === undefined || Reflect.getMetadata(METHOD_METADATA, h) === undefined) return [];
      return [{ route: `${C.name}.${k} ${base}/${path}`, need: Reflect.getMetadata(NEED_KEY, h) ?? classNeed, module: Reflect.getMetadata(MODULE_KEY, h) ?? Reflect.getMetadata(MODULE_KEY, C) }];
    });
  });

  it('found the routes', () => expect(routes.length).toBeGreaterThan(30));
  it.each(routes.map((r) => [r.route, r.need]))('%s', (_route, need) => {
    expect(need === 'any' || need === 'public' || (Array.isArray(need) && need.length > 0)).toBe(true);
  });
});

describe('every API route belongs to a module or to the platform', () => {
  const routes = CONTROLLERS.flatMap((C) => {
    const base = Reflect.getMetadata(PATH_METADATA, C) ?? '';
    return Object.getOwnPropertyNames(C.prototype).filter((k) => k !== 'constructor').flatMap((k) => {
      const h = (C.prototype as unknown as Record<string, object>)[k]!;
      if (Reflect.getMetadata(PATH_METADATA, h) === undefined || Reflect.getMetadata(METHOD_METADATA, h) === undefined) return [];
      return [{ route: `${C.name}.${k} ${base}/${Reflect.getMetadata(PATH_METADATA, h)}`, module: Reflect.getMetadata(MODULE_KEY, h) ?? Reflect.getMetadata(MODULE_KEY, C) }];
    });
  });
  it.each(routes.map((r) => [r.route, r.module]))('%s', (_route, module) => {
    expect(module === 'core' || (MODULES as readonly string[]).includes(module as string)).toBe(true);
  });
  it('every sellable module has routes, and Core is declared explicitly (no route is left undeclared)', () => {
    const used = new Set(routes.map((r) => r.module));
    for (const m of MODULES) expect(used.has(m), m).toBe(true);
    expect(used.has('core')).toBe(true);
  });
});

describe('the few routes two modules share', () => {
  // A reply from a freight partner is Sales' and a reply from a haulier is Transport's: the guard lets in a company with either, and the handler checks which one the reply is for.
  const shared = CONTROLLERS.flatMap((C) => Object.getOwnPropertyNames(C.prototype).flatMap((k) => {
    const h = (C.prototype as unknown as Record<string, object>)[k]!;
    const any = Reflect.getMetadata(MODULES_ANY_KEY, h) as string[] | undefined;
    return any ? [{ route: `${C.name}.${k}`, any }] : [];
  }));
  it('are exactly these, each declaring two real modules', () => {
    expect(shared.map((s) => s.route).sort()).toEqual(['SalesController.attachment', 'SalesController.followup', 'SalesController.handQuote', 'SalesController.received', 'SalesController.reread']);
    for (const s of shared) { expect(s.any).toEqual(['sales', 'transport']); for (const m of s.any) expect(MODULES as readonly string[]).toContain(m); }
  });
});
