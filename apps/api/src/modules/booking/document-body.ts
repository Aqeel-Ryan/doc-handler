import type { IncomingMessage, ServerResponse } from 'node:http';

/** The protection document upload: a PDF of at most 10 MB, as base64 inside JSON about 14 MB, so POST /settings/protection-document reads up to 14.5 MB (every other route keeps the 1 MB parser; a bigger body is refused before it is read). */
export const DOCUMENT_PATH = /^\/settings\/protection-document\/?$/;
export const DOCUMENT_BODY_LIMIT = 14_500_000;

type Req = IncomingMessage & { body?: unknown; _body?: boolean; method?: string; url?: string; originalUrl?: string; headers: IncomingMessage['headers'] };

/** Express-style middleware: reads JSON up to DOCUMENT_BODY_LIMIT for POST on the document path only. Without a session cookie nothing is read (the request falls through to the sign-in check). */
export function protectionDocumentBodyParser(req: Req, res: ServerResponse, next: (err?: unknown) => void): void {
  const path = (req.originalUrl ?? req.url ?? '').split('?')[0]!;
  const type = String(req.headers['content-type'] ?? '');
  if (req.method !== 'POST' || !DOCUMENT_PATH.test(path) || !/^application\/json\b/i.test(type) || !/(^|;\s*)(__Host-)?spot_session=/.test(String(req.headers.cookie ?? ''))) return next();
  const refuse = () => {
    res.statusCode = 413;
    res.setHeader('content-type', 'application/json');
    res.setHeader('connection', 'close');
    res.end(JSON.stringify({ error: { code: 'too_big', message: 'The document is larger than 10 MB. Choose a smaller PDF.', params: {} } }));
  };
  if (Number(req.headers['content-length'] ?? 0) > DOCUMENT_BODY_LIMIT) return refuse();
  const chunks: Buffer[] = [];
  let size = 0;
  req.on('data', (c: Buffer) => { size += c.length; if (size > DOCUMENT_BODY_LIMIT) { chunks.length = 0; refuse(); } else chunks.push(c); });
  req.on('end', () => {
    if (size > DOCUMENT_BODY_LIMIT) return;
    try { req.body = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; req._body = true; next(); } catch { res.statusCode = 400; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: { code: 'invalid', message: 'That is not valid JSON.', params: {} } })); }
  });
  req.on('error', (e) => next(e));
}
