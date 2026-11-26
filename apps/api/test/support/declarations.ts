import 'reflect-metadata';
import { MODULES } from '@marsa/kernel';
import { MODULE_KEY } from '../../src/common/module.guard.ts';

const PATH_METADATA = 'path';
const METHOD_METADATA = 'method';

/** The module (or core) each route declares; undefined when it declares nothing. */
export function routeModules(controllers: Array<new (...a: never[]) => unknown>): Array<{ route: string; module: unknown }> {
  return controllers.flatMap((C) => {
    const base = Reflect.getMetadata(PATH_METADATA, C) ?? '';
    return Object.getOwnPropertyNames(C.prototype).filter((k) => k !== 'constructor').flatMap((k) => {
      const h = (C.prototype as unknown as Record<string, object>)[k]!;
      if (Reflect.getMetadata(PATH_METADATA, h) === undefined || Reflect.getMetadata(METHOD_METADATA, h) === undefined) return [];
      return [{ route: `${C.name}.${k} ${base}/${Reflect.getMetadata(PATH_METADATA, h)}`, module: Reflect.getMetadata(MODULE_KEY, h) ?? Reflect.getMetadata(MODULE_KEY, C) }];
    });
  });
}
const valid = (m: unknown) => m === 'core' || (MODULES as readonly string[]).includes(m as string);
/** Routes with no valid declaration. Must be empty. */
export const undeclaredRoutes = (c: Array<new (...a: never[]) => unknown>) => routeModules(c).filter((r) => !valid(r.module)).map((r) => r.route);
/** Names (jobs, tools, commands) with no valid declaration in a registry. */
export const undeclaredNames = (names: readonly string[], registry: Record<string, unknown>) => names.filter((n) => !valid(registry[n]));
