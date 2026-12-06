import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Response } from 'express';

/** The one error shape: { error: { code, message, params } }. A thing the person may not see is 404, never 403. */
export class Coded extends HttpException {
  constructor(status: number, readonly code: string, message: string, readonly params: Record<string, unknown> = {}) {
    super({ code, message, params }, status);
  }
}
export const notFound = (what = 'That could not be found.') => new Coded(404, 'not_found', what);
export const invalid = (message: string, params: Record<string, unknown> = {}) => new Coded(400, 'invalid', message, params);
export const forbidden = (message = 'You cannot do that.') => new Coded(403, 'forbidden', message);
export const conflict = (code: string, message: string) => new Coded(409, code, message);

const NAMES: Record<number, string> = { 400: 'invalid', 401: 'unauthenticated', 403: 'forbidden', 404: 'not_found', 409: 'conflict', 410: 'gone', 422: 'invalid', 429: 'locked' };

@Catch()
export class CodedErrorFilter implements ExceptionFilter {
  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (err instanceof HttpException) {
      const status = err.getStatus();
      const body = err.getResponse();
      const o = typeof body === 'object' && body ? (body as Record<string, unknown>) : { message: String(body) };
      const code = typeof o.code === 'string' ? o.code : (NAMES[status] ?? 'error');
      const message = typeof o.message === 'string' ? o.message : Array.isArray(o.message) ? o.message.join('; ') : err.message;
      res.status(status).json({ error: { code, message, params: o.params ?? {} } });
      return;
    }
    // A body over the route's limit is the caller's mistake, not ours: say so (413) instead of a 500.
    if (err && typeof err === 'object' && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'too_large', message: 'That is too large to send in one go.', params: {} } });
      return;
    }
    // A value that is not on a code list (a country, a currency, a unit ...): the caller's mistake, said plainly (400). The ref_* lists are the data's code lists (decision 47).
    const pg = err as { code?: string; detail?: string; column?: string };
    if (pg && pg.code === '23503' && typeof pg.detail === 'string' && /is not present in table "ref_/.test(pg.detail)) {
      const what = /Key \(([a-z_]+)\)/.exec(pg.detail)?.[1]?.replace(/_/g, ' ') ?? 'value';
      res.status(400).json({ error: { code: 'invalid', message: `That ${what} is not on the list of allowed values.`, params: {} } });
      return;
    }
    // A value the data rules refuse (a check on the table): the caller's mistake, said plainly (400)
    if (pg && pg.code === '23514') { res.status(400).json({ error: { code: 'invalid', message: 'That value is not allowed here. Check it and try again.', params: {} } }); return; }
    // Anything unexpected: log it, tell the person nothing about internals.
    console.error('[api] unexpected error:', err instanceof Error ? err.stack ?? err.message : err);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: { code: 'error', message: 'Something went wrong on our side. Try again.', params: {} } });
  }
}
