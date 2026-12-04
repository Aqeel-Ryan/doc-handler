import type { IncomingMessage, ServerResponse } from 'node:http';

/** At most 5 images of 5 MB, or a scanned PDF: as base64 inside JSON that is about 34 MB, so POST /rfqs/read-image reads up to 35 MB (every other route keeps the 1 MB parser). */
export const READ_IMAGE_MOUNT = '/rfqs/read-image';
export const READ_IMAGE_BODY_LIMIT = 35 * 1024 * 1024;

type Req = IncomingMessage & { body?: unknown; _body?: boolean; method?: string; url?: string; headers: IncomingMessage['headers'] };

/**
 * Express-style middleware mounted on '/rfqs/read-image' (the same raised-limit pattern as the sanctions import and the rate-sheet upload): reads JSON up to READ_IMAGE_BODY_LIMIT for POST only.
 * The global 1 MB parser then skips the request, because the body is already read. A request with no session cookie is not read at all (it falls through to the sign-in check).
 */
export function readImageBodyParser(req: Req, res: ServerResponse, next: (err?: unknown) => void): void {
  const path = (req.url ?? '').split('?')[0]!.replace(/\/+$/, '');
  const type = String(req.headers['content-type'] ?? '');
  if (req.method !== 'POST' || path !== '' || !/^application\/json\b/i.test(type) || !/(^|;\s*)(__Host-)?spot_session=/.test(String(req.headers.cookie ?? ''))) return next();
  const refuse = () => {
    res.statusCode = 413;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: { code: 'too_large', message: 'The images are larger than 25 MB in all.', params: {} } }));
    req.destroy();
  };
  if (Number(req.headers['content-length'] ?? 0) > READ_IMAGE_BODY_LIMIT) return refuse();
  const chunks: Buffer[] = [];
  let size = 0;
  req.on('data', (c: Buffer) => { size += c.length; if (size > READ_IMAGE_BODY_LIMIT) { chunks.length = 0; refuse(); } else chunks.push(c); });
  req.on('end', () => {
    if (size > READ_IMAGE_BODY_LIMIT) return;
    try { req.body = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; req._body = true; next(); } catch { req.body = undefined; res.statusCode = 400; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: { code: 'invalid', message: 'That request is not valid.', params: {} } })); }
  });
  req.on('error', (e) => next(e));
}
