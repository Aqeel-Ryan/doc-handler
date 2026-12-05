import type { IncomingMessage, ServerResponse } from 'node:http';

/** The logo upload: at most 5 MB (shrunk to 600 x 200 and 150 KB on arrival), as base64 inside JSON that is about 7 MB, so POST /me/footer/logo reads up to 7.2 MB (every other route keeps the 1 MB parser; a bigger body is refused before it is read). */
export const LOGO_PATH = /^\/me\/footer\/logo\/?$/;
export const LOGO_BODY_LIMIT = 7_200_000;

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
    res.end(JSON.stringify({ error: { code: 'too_big', message: 'The logo is larger than 5 MB. Choose a smaller picture, then add it again.', params: {} } }));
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
