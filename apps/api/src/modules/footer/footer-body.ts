import type { IncomingMessage, ServerResponse } from 'node:http';

/** The logo: at most 150 KB, as base64 inside JSON that is about 200 KB, so POST /me/footer/logo reads up to 300 KB (every other route keeps the 1 MB parser; this route is smaller than that on purpose: a bigger body is refused before it is read). */
export const LOGO_PATH = /^\/me\/footer\/logo\/?$/;
export const LOGO_BODY_LIMIT = 300 * 1024;

type Req = IncomingMessage & { body?: unknown; _body?: boolean; method?: string; url?: string; originalUrl?: string; headers: IncomingMessage['headers'] };

/** Express-style middleware: reads JSON up to LOGO_BODY_LIMIT for POST on the logo path only. Without a session cookie nothing is read (the request falls through to the sign-in check). */
export function footerLogoBodyParser(req: Req, res: ServerResponse, next: (err?: unknown) => void): void {
  const path = (req.originalUrl ?? req.url ?? '').split('?')[0]!;
  const type = String(req.headers['content-type'] ?? '');
  if (req.method !== 'POST' || !LOGO_PATH.test(path) || !/^application\/json\b/i.test(type) || !/(^|;\s*)(__Host-)?spot_session=/.test(String(req.headers.cookie ?? ''))) return next();
  const refuse = () => {
    res.statusCode = 413;
    res.setHeader('content-type', 'application/json');
    res.setHeader('connection', 'close');   // the rest of the body is not read: the connection ends after this answer
    res.end(JSON.stringify({ error: { code: 'too_big', message: 'The logo is larger than 150 KB. Make it smaller, then add it again.', params: {} } }));
  };
  if (Number(req.headers['content-length'] ?? 0) > LOGO_BODY_LIMIT) return refuse();
  const chunks: Buffer[] = [];
  let size = 0;
  req.on('data', (c: Buffer) => { size += c.length; if (size > LOGO_BODY_LIMIT) { chunks.length = 0; refuse(); } else chunks.push(c); });
  req.on('end', () => {
    if (size > LOGO_BODY_LIMIT) return;
    try { req.body = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; req._body = true; next(); } catch { res.statusCode = 400; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: { code: 'invalid', message: 'That is not valid JSON.', params: {} } })); }
  });
  req.on('error', (e) => next(e));
}
