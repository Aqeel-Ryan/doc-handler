import 'reflect-metadata';
import type { ModuleName } from '@marsa/kernel';
import { CONTROLLERS } from '../../src/app.module.ts';
import { MODULE_KEY, MODULES_ANY_KEY } from '../../src/common/module.guard.ts';

/** Every API route with the module it declares (or core), its verb and a URL with every id filled in, for tests that call each route as a company that has some modules and not others. */
const PATH = 'path', METHOD = 'method', VERBS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
export const ID = '00000000-0000-4000-8000-0000000000aa';
export const routes = CONTROLLERS.flatMap((C) => {
  const base = Reflect.getMetadata(PATH, C) ?? '';
  return Object.getOwnPropertyNames(C.prototype).filter((k) => k !== 'constructor').flatMap((k) => {
    const h = (C.prototype as unknown as Record<string, object>)[k]!;
    const p = Reflect.getMetadata(PATH, h), m = Reflect.getMetadata(METHOD, h);
    if (p === undefined || m === undefined) return [];
    const module = (Reflect.getMetadata(MODULE_KEY, h) ?? Reflect.getMetadata(MODULE_KEY, C)) as ModuleName | 'core';
    const any = (Reflect.getMetadata(MODULES_ANY_KEY, h) ?? Reflect.getMetadata(MODULES_ANY_KEY, C)) as ModuleName[] | undefined;
    return [{ any, method: VERBS[m] ?? 'GET', url: `/${[base, p].filter(Boolean).join('/')}`.replace(/\/+/g, '/').replace(/:[A-Za-z]+/g, ID), module }];
  });
});
