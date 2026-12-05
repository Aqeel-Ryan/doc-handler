import type { IncomingMessage, ServerResponse } from 'node:http';

/** A file added to a draft: at most 20 MB, as base64 inside JSON that is about 27.5 MB, so POST /inbox/:mailbox/drafts/:id/attachments reads up to 28 MB (every other route keeps the 1 MB parser). */
export const ATTACH_PATH = /^\/inbox\/[0-9a-f-]{36}\/drafts\/[A-Za-z0-9_=+.-]{1,400}\/attachments\/?$/i;
export const ATTACH_BODY_LIMIT = 28 * 1024 * 1024;

type Req = IncomingMessage & { body?: unknown; _body?: boolean; method?: string; url?: string; originalUrl?: string; headers: IncomingMessage['headers'] };

/** Express-style middleware: reads JSON up to ATTACH_BODY_LIMIT for POST on the attachments path only (the global 1 MB parser then skips the request). No session cookie: not read at all (falls through to the sign-in check). */
export function composeAttachBodyParser(req: Req, res: ServerResponse, next: (err?: unknown) => void): void {
  const path = (req.originalUrl ?? req.url ?? '').split('?')[0]!;
  const type = String(req.headers['content-type'] ?? '');
  if (req.method !== 'POST' || !ATTACH_PATH.test(path) || !/^application\/json\b/i.test(type) || !/(^|;\s*)(__Host-)?spot_session=/.test(String(req.headers.cookie ?? ''))) return next();
  const refuse = () => {
    res.statusCode = 413;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: { code: 'too_big', message: 'That is too large: a file is 20 MB at most, and all the files together 25 MB.', params: {} } }));
    req.destroy();
  };
  if (Number(req.headers['content-length'] ?? 0) > ATTACH_BODY_LIMIT) return refuse();
  const chunks: Buffer[] = [];
  let size = 0;
  req.on('data', (c: Buffer) => { size += c.length; if (size > ATTACH_BODY_LIMIT) { chunks.length = 0; refuse(); } else chunks.push(c); });
  req.on('end', () => {
    if (size > ATTACH_BODY_LIMIT) return;
    try { req.body = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; req._body = true; next(); } catch { res.statusCode = 400; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: { code: 'invalid', message: 'That is not valid JSON.', params: {} } })); }
  });
  req.on('error', (e) => next(e));
}
