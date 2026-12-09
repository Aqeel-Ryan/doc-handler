import type { NextFunction, Request, Response } from 'express';

/**
 * S5 (round 5.4): the API's minimum headers. Every answer is JSON for one signed-in person, so it is never kept by a cache (`Cache-Control: no-store`) and never sniffed (`nosniff`).
 * Set before the handler runs: a route that sends a file sets its own values after this (setHeader replaces), e.g. the quotation PDF's `private, no-store`.
 */
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  next();
}
