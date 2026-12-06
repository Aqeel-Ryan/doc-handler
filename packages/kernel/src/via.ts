import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * HOW A REVIEW REACHED THE SERVICE (the review log's `via`): from the web screens ('web') or from a card Aqeel showed and the person clicked ('aqeel').
 * A card click reaches the service through the very same route as a screen click, with no request context of its own, so the marker lives here: an AsyncLocalStorage store,
 * opened by a middleware around the WHOLE request (`viaMiddleware`, apps/api createApp) as { via: 'web' }, and set to 'aqeel' by the card interceptor ONLY when the card was actually
 * claimed (never for a header that names no card of the person, nor a refused one). `recordReview` reads it when its caller passes no `via`. Outside a request (the worker, a test
 * calling a service directly) there is no store and the answer is 'web'.
 */
export type Via = 'web' | 'aqeel';
interface Store { via: Via }
const als = new AsyncLocalStorage<Store>();

/** Express/Nest middleware: everything this request does, however deep and however asynchronous, sees one store that starts as 'web'. */
export function viaMiddleware(_req: unknown, _res: unknown, next: () => void): void { als.run({ via: 'web' }, next); }
/** The same, for a caller that is not a request (a test): runs `fn` with a fresh 'web' store. */
export const withVia = <T>(fn: () => T): T => als.run({ via: 'web' }, fn);
/** Marks the current request. A no-op outside a request (no store). */
export function markVia(via: Via): void { const s = als.getStore(); if (s) s.via = via; }
/** What the current request is marked as ('web' when there is none). */
export const currentVia = (): Via => als.getStore()?.via ?? 'web';
