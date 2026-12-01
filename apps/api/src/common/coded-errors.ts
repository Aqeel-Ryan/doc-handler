import { ArgumentsHost, Catch, HttpException, Logger, type ExceptionFilter } from '@nestjs/common';
import { codify, errorCodeFor, STATUS_ERROR_CODES } from '@marsa/kernel';
import { obs } from '@marsa/platform';

/**
 * Every error the API sends has the same shape: `statusCode`, `message` (English, for a person), `error` (the HTTP name), and `error_code` (a stable identifier a client can branch on; docs/reference/API-ERRORS.md).
 * Two older fields stay as they were: `reason` (where a route set one) and `code` + `params` (the message template the web translates from, D-63, added when the message was composed from a known template).
 * Nothing already sent is removed or changed. An error nobody expected is answered with a plain 500 that carries no detail, and is logged and captured here instead.
 */
@Catch()
export class CodedErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('Unhandled');

  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<{ status(n: number): { json(b: unknown): void } }>();
    if (e instanceof HttpException) {
      const body = e.getResponse();
      const obj: Record<string, unknown> = typeof body === 'string' ? { statusCode: e.getStatus(), message: body } : { ...(body as Record<string, unknown>) };
      const msg = typeof obj.message === 'string' ? obj.message : null;
      const coded = msg ? codify(msg) : null;
      const status = e.getStatus();
      res.status(status).json({ ...obj, ...(coded ? { code: coded.code, params: coded.params } : {}), error_code: errorCodeFor(status, obj) });
      return;
    }
    // A client error raised below Nest (an oversized or malformed body): it carries its own 4xx status and a safe message.
    const x = e as { status?: unknown; statusCode?: unknown; message?: unknown } | null;
    const s = Number(x?.statusCode ?? x?.status);
    if (Number.isInteger(s) && s >= 400 && s < 500) {
      res.status(s).json({ statusCode: s, message: typeof x?.message === 'string' ? x.message : 'Bad request', error_code: STATUS_ERROR_CODES[s] ?? 'bad_request' });
      return;
    }
    this.log.error(e instanceof Error ? (e.stack ?? e.message) : String(e));
    obs().captureError(e, { source: 'api' });
    res.status(500).json({ statusCode: 500, message: 'Internal server error', error_code: 'server_error' });
  }
}
