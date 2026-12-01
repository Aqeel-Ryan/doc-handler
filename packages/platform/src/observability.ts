import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Observability behind an interface (brief section 8): structured logs carrying the request and tenant ids, metrics, spans, and error capture. The product code talks only to `Observability`;
 * what receives it is a choice made at start-up. Today: JSON lines on stdout (`consoleObservability`, what a log shipper reads), or nothing (`noopObservability`). An error tracker, a metrics
 * backend or a tracer (Sentry, OpenTelemetry, Cloud Monitoring) is one more implementation of this interface and needs no change to a caller: none is chosen or paid for here
 * (docs/reference/EXTERNAL_DEPENDENCIES.md). No log line, metric tag or span attribute may carry a document's content, a customer's address or a secret: callers pass ids and counts.
 */
export type Level = 'debug' | 'info' | 'warn' | 'error';
export interface Fields { [k: string]: string | number | boolean | null | undefined }
export interface Context { requestId?: string; tenantId?: string | null; userId?: string | null; job?: string }

export interface Observability {
  readonly id: string;
  log(level: Level, message: string, fields?: Fields): void;
  /** A counter or gauge sample. `tags` are low-cardinality labels (task, status, queue), never ids of a person or a file. */
  metric(name: string, value: number, tags?: Fields): void;
  /** Runs `fn` as a named span and records its duration and outcome. Returns what `fn` returns, rethrows what it throws. */
  span<T>(name: string, fn: () => Promise<T>, fields?: Fields): Promise<T>;
  /** An error worth a person's attention (an error tracker's input). */
  captureError(error: unknown, fields?: Fields): void;
}

const ctx = new AsyncLocalStorage<Context>();
/** Runs `fn` with these ids on every log line, metric and error made inside it (the request id of an API call, the tenant and job of a queue job). */
export const withContext = <T>(c: Context, fn: () => T): T => ctx.run({ ...ctx.getStore(), ...c }, fn);
export const currentContext = (): Context => ctx.getStore() ?? {};

/** Cloud Logging ranks an entry by `severity`; a line without it shows as DEFAULT. Same lines otherwise (`level` stays for anything already reading it). */
const SEVERITY: Record<Level, string> = { debug: 'DEBUG', info: 'INFO', warn: 'WARNING', error: 'ERROR' };
const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
/** Keys that are never written, whatever a caller passes (defence in depth; callers should not pass them at all). */
const REDACT = /pass(word)?|secret|token|authorization|cookie|api[_-]?key|mfa|otp|iban|email|body|text|content/i;
const clean = (f: Fields | undefined): Fields => Object.fromEntries(Object.entries(f ?? {}).map(([k, v]) => [k, REDACT.test(k) ? '[redacted]' : v]));

export function consoleObservability(opts: { write?: (line: string) => void; min?: Level; now?: () => Date } = {}): Observability {
  const write = opts.write ?? ((l: string) => process.stdout.write(`${l}\n`));
  const min = LEVELS[opts.min ?? 'info'], now = opts.now ?? (() => new Date());
  const emit = (kind: string, rest: Record<string, unknown>, level: Level = 'info') => {
    if (LEVELS[level] < min) return;
    write(JSON.stringify({ t: now().toISOString(), kind, level, severity: SEVERITY[level], ...currentContext(), ...rest }));
  };
  const err = (e: unknown) => (e instanceof Error ? { name: e.name, message: e.message.slice(0, 300) } : { message: String(e).slice(0, 300) });
  return {
    id: 'console',
    log: (level, message, fields) => emit('log', { message, ...clean(fields) }, level),
    metric: (name, value, tags) => emit('metric', { name, value, ...clean(tags) }),
    async span(name, fn, fields) {
      const t0 = performance.now();
      try { const r = await fn(); emit('span', { name, ms: Math.round(performance.now() - t0), ok: true, ...clean(fields) }); return r; }
      catch (e) { emit('span', { name, ms: Math.round(performance.now() - t0), ok: false, error: err(e), ...clean(fields) }, 'error'); throw e; }
    },
    captureError: (e, fields) => emit('error', { error: err(e), ...clean(fields) }, 'error'),
  };
}

export const noopObservability: Observability = { id: 'noop', log() {}, metric() {}, span: (_n, fn) => fn(), captureError() {} };

let current: Observability = process.env.VITEST ? noopObservability : consoleObservability({ min: process.env.LOG_LEVEL === 'debug' ? 'debug' : 'info' });
/** The process-wide instance. Replace it once at start-up (`setObservability`), tests set `noopObservability`. */
export const obs = (): Observability => current;
export const setObservability = (o: Observability): void => { current = o; };
