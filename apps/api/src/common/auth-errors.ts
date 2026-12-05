import { AuthError } from '@spot/access';
import { Coded } from './errors.ts';

/** Sign-in and invite errors from @spot/access as coded HTTP errors. Anything else is rethrown. */
export function authHttp(e: unknown): never {
  if (e instanceof AuthError) {
    switch (e.code) {
      case 'invalid': return fail(401, 'invalid', e);
      case 'weak_password': case 'exists': return fail(400, e.code, e);
      case 'locked': return fail(429, 'locked', e);
      case 'not_found': return fail(404, 'not_found', e);
      case 'expired': case 'used': return fail(410, 'gone', e);
      case 'last_owner': return fail(409, 'last_owner', e);
      case 'mfa_required': return fail(401, 'mfa_required', e);
      default: return fail(403, 'forbidden', e);
    }
  }
  throw e;
}
const fail = (status: number, code: string, e: AuthError): never => { throw new Coded(status, code, e.message, e.params ?? {}); };
