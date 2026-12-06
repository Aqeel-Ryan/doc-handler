import { NotReady } from '@spot/intake/service';
import { QuotingError } from '@spot/quoting';
import { Coded } from '../../common/errors.ts';
import { sourcingError } from '../partners/partners.controller.ts';

/**
 * Runs ONE answer of a merged review screen (decision 23). The answer's own service function is called as it always was; when it refuses, the refusal is that check's own (its own code and words, as on the
 * single routes) with the NAME of the answer added (`params.answer`), so the screen can show it beside the right question. The refusal is thrown out of the one transaction: nothing the screen posted is kept.
 */
export async function named<T>(answer: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); }
  catch (e) {
    if (e instanceof Coded) throw new Coded(e.getStatus(), e.code, e.message, { ...e.params, answer });
    if (e instanceof NotReady) throw new Coded(409, 'not_ready', e.message, { missing: e.missing, answer });
    if (e instanceof QuotingError) {
      const status = e.code === 'not_found' ? 404 : e.code === 'conflict' ? 409 : e.code === 'invalid' ? 400 : 422;
      throw new Coded(status, e.code, e.message, { ...(e.params ?? {}), answer });
    }
    try { return sourcingError(e); } catch (x) {
      if (x instanceof Coded) throw new Coded(x.getStatus(), x.code, x.message, { ...x.params, answer });
      throw x;
    }
  }
}
