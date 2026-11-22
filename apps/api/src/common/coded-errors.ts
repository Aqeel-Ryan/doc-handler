import { ArgumentsHost, Catch, HttpException, type ExceptionFilter } from '@nestjs/common';
import { codify } from '@marsa/kernel';

/**
 * Adds `code` and `params` to an error response whose message was composed from a known template (D-63), so the web can show it in the reader's language. The English `message`, the status and
 * every other field are unchanged (logs and any client that ignores the new fields see exactly what they saw before). A message that matches no template is sent as it was.
 */
@Catch(HttpException)
export class CodedErrorFilter implements ExceptionFilter {
  catch(e: HttpException, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<{ status(n: number): { json(b: unknown): void } }>();
    const body = e.getResponse();
    const obj: Record<string, unknown> = typeof body === 'string' ? { statusCode: e.getStatus(), message: body } : { ...(body as Record<string, unknown>) };
    const msg = typeof obj.message === 'string' ? obj.message : null;
    const coded = msg ? codify(msg) : null;
    res.status(e.getStatus()).json(coded ? { ...obj, code: coded.code, params: coded.params } : obj);
  }
}
