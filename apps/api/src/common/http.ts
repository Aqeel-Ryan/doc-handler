import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, NotFoundException, PayloadTooLargeException, UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { z } from 'zod';
import { AuthError } from '@marsa/access';
import { WorkflowError } from '@marsa/module-workflow';
import { JobError, PairingError, ReplacementError, ReviewError, SettingsError, ShipmentError, UploadRejected } from '@marsa/module-consistency';

type Issues = z.ZodIssue[];
/** "path: message; …" (the default). */
export const withPath = (issues: Issues) => issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
/** "message; …" without field paths. */
export const messagesOnly = (issues: Issues) => issues.map((i) => i.message).join('; ');

/** Validates a request body; 400 with the given message (or one built from the issues) when it does not fit. */
export function parse<T extends z.ZodTypeAny>(schema: T, body: unknown, onError: string | ((issues: Issues) => string) = withPath): z.infer<T> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new BadRequestException(typeof onError === 'string' ? onError : onError(r.error.issues));
  return r.data;
}

/** Domain errors from module-consistency as HTTP errors. Anything else is rethrown. */
export function mapErrors(err: unknown): never {
  if (err instanceof UploadRejected) {
    if (err.code === 'not_found') throw new NotFoundException(err.message);
    if (err.code === 'too_large') throw new PayloadTooLargeException(err.message);
    if (err.code === 'extension' || err.code === 'mime_mismatch') throw new UnsupportedMediaTypeException(err.message);
    if (err.code === 'page_limit') throw new ConflictException(err.message);
    if (err.code === 'unreadable') throw new UnprocessableEntityException(err.message);
    throw new BadRequestException(err.message);
  }
  if (err instanceof ReviewError) throw new BadRequestException(err.message);
  if (err instanceof SettingsError) throw new BadRequestException(err.message);
  if (err instanceof PairingError || err instanceof JobError) throw new BadRequestException(err.message);
  if (err instanceof ReplacementError) throw new ConflictException(err.message);
  if (err instanceof ShipmentError) {
    if (err.code === 'not_found') throw new NotFoundException(err.message);
    throw new ConflictException(err.message);
  }
  throw err;
}

/** Sign-in and invite errors from @marsa/access as HTTP errors. Anything else is rethrown. */
export function authHttpError(e: unknown): never {
  if (e instanceof AuthError) {
    if (e.code === 'invalid' || e.code === 'weak_password' || e.code === 'exists') throw new BadRequestException(e.message);
    if (e.code === 'locked') throw new HttpException(e.message, 429);
    if (e.code === 'not_found') throw new NotFoundException(e.message);
    if (e.code === 'expired' || e.code === 'used') throw new HttpException(e.message, 410);
    if (e.code === 'forbidden' && e.reason) throw new ForbiddenException({ statusCode: 403, error: 'Forbidden', reason: e.reason, message: e.message });
    if (e.code === 'forbidden' || e.code === 'last_owner' || e.code === 'unverified' || e.code === 'mfa_required') throw new ForbiddenException(e.message);
  }
  throw e;
}

/** Job and hand-off errors from @marsa/module-workflow as HTTP errors. Anything else is rethrown. */
export function workflowHttpError(e: unknown): never {
  if (e instanceof WorkflowError) {
    if (e.code === 'not_found') throw new NotFoundException(e.message);
    if (e.code === 'forbidden') throw new ForbiddenException(e.message);
    if (e.code === 'conflict') throw new ConflictException(e.message);
    throw new BadRequestException(e.message);
  }
  throw e;
}
