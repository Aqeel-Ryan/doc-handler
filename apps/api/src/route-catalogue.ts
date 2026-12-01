import 'reflect-metadata';
import { MODULE_KEY } from './common/module.guard.ts';
import { NEED_KEY } from './common/permission.guard.ts';

// Nest's own metadata keys and method numbers (@nestjs/common/constants, RequestMethod).
const PATH_METADATA = 'path', METHOD_METADATA = 'method';
const METHODS: Record<number, string> = { 0: 'get', 1: 'post', 2: 'put', 3: 'delete', 4: 'patch', 6: 'options', 7: 'head' };

export interface RouteInfo { method: string; path: string; controller: string; handler: string; module: string; need: 'public' | 'any' | string[] }

const join = (...parts: unknown[]): string => '/' + parts.filter((p): p is string => typeof p === 'string').join('/').split('/').filter(Boolean).join('/');

/** Every route the API serves, read from the decorators on the controllers (so it cannot drift from the code): method, path (`:id` written `{id}`), the module it belongs to and what it needs. */
export function routeCatalogue(controllers: readonly object[]): RouteInfo[] {
  return controllers.flatMap((C) => {
    const ctl = C as { name: string; prototype: object };
    const base = Reflect.getMetadata(PATH_METADATA, C) as string | undefined;
    return Object.getOwnPropertyNames(ctl.prototype).filter((k) => k !== 'constructor').flatMap((k) => {
      const h = (ctl.prototype as Record<string, object>)[k];
      if (!h || typeof h !== 'function') return [];
      const sub = Reflect.getMetadata(PATH_METADATA, h) as string | undefined, m = Reflect.getMetadata(METHOD_METADATA, h) as number | undefined;
      if (sub === undefined || m === undefined || !(m in METHODS)) return [];
      return [{
        method: METHODS[m]!, path: join(base, sub).replace(/:([A-Za-z0-9_]+)/g, '{$1}'), controller: ctl.name, handler: k,
        module: (Reflect.getMetadata(MODULE_KEY, h) ?? Reflect.getMetadata(MODULE_KEY, C) ?? 'core') as string,
        need: (Reflect.getMetadata(NEED_KEY, h) ?? Reflect.getMetadata(NEED_KEY, C) ?? 'any') as RouteInfo['need'],
      }];
    });
  });
}
