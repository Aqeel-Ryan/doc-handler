import type { IncomingMessage, ServerResponse } from 'node:http';

/** The decoded file is capped at 20 MB; as base64 inside JSON that is about 27 MB, so this one route reads up to 28 MB (every other route keeps the 1 MB parser). */
export const IMPORT_PATH = '/sanctions/lists/import';
export const IMPORT_BODY_LIMIT = 28 * 1024 * 1024;

type Req = IncomingMessage & { body?: unknown; _body?: boolean; method?: string; headers: IncomingMessage['headers'] };

/**
 * Express-style middleware for POST /sanctions/lists/import ONLY (mounted on that path before the global 1 MB JSON parser; that parser then skips the request, because the body is already read).
 * It reads JSON up to IMPORT_BODY_LIMIT. A request with no session cookie is not read at all (it falls through to the 1 MB parser and the sign-in check).
 */
export function importBodyParser(req: Req, res: ServerResponse, next: (err?: unknown) => void): void {
  const type = String(req.headers['content-type'] ?? '');
  if (req.method !== 'POST' || !/^application\/json\b/i.test(type) || !/(^|;\s*)(__Host-)?spot_session=/.test(String(req.headers.cookie ?? ''))) return next();
  const declared = Number(req.headers['content-length'] ?? 0);
  const refuse = () => {
    res.statusCode = 413;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: { code: 'too_large', message: 'The file is larger than 20 MB.', params: {} } }));
    req.destroy();
  };
  if (declared > IMPORT_BODY_LIMIT) return refuse();
  const chunks: Buffer[] = [];
  let size = 0;
  req.on('data', (c: Buffer) => { size += c.length; if (size > IMPORT_BODY_LIMIT) { chunks.length = 0; refuse(); } else chunks.push(c); });
  req.on('end', () => {
    if (size > IMPORT_BODY_LIMIT) return;
    try { req.body = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; req._body = true; next(); } catch { req.body = undefined; res.statusCode = 400; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: { code: 'invalid', message: 'That request is not valid.', params: {} } })); }
  });
  req.on('error', (e) => next(e));
}
