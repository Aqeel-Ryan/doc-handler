import type { IncomingMessage, ServerResponse } from 'node:http';

/** A workbook is at most 10 MB; as base64 inside JSON that is about 14 MB, so the rate-sheet upload routes read up to 14.5 MB (every other route keeps the 1 MB parser). */
export const RATES_UPLOAD_MOUNT = '/rates/sheets';
export const RATES_UPLOAD_BODY_LIMIT = 14_500_000;
/** The base64 length of 10 MB. */
export const RATES_XLSX_BASE64_MAX = Math.ceil((10 * 1024 * 1024) / 3) * 4;

type Req = IncomingMessage & { body?: unknown; _body?: boolean; method?: string; url?: string; headers: IncomingMessage['headers'] };

/**
 * Express-style middleware mounted on '/rates/sheets': it reads JSON up to RATES_UPLOAD_BODY_LIMIT for POST /rates/sheets and POST /rates/sheets/preview ONLY (the mount strips the prefix, so the
 * path here is '' or '/preview'). The global 1 MB parser then skips the request, because the body is already read. A request with no session cookie is not read at all.
 */
export function ratesUploadBodyParser(req: Req, res: ServerResponse, next: (err?: unknown) => void): void {
  const path = (req.url ?? '').split('?')[0]!.replace(/\/+$/, '');
  const type = String(req.headers['content-type'] ?? '');
  if (req.method !== 'POST' || (path !== '' && path !== '/preview') || !/^application\/json\b/i.test(type) || !/(^|;\s*)(__Host-)?spot_session=/.test(String(req.headers.cookie ?? ''))) return next();
  const refuse = () => {
    res.statusCode = 413;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: { code: 'too_large', message: 'The file is larger than 10 MB.', params: {} } }));
    req.destroy();
  };
  if (Number(req.headers['content-length'] ?? 0) > RATES_UPLOAD_BODY_LIMIT) return refuse();
  const chunks: Buffer[] = [];
  let size = 0;
  req.on('data', (c: Buffer) => { size += c.length; if (size > RATES_UPLOAD_BODY_LIMIT) { chunks.length = 0; refuse(); } else chunks.push(c); });
  req.on('end', () => {
    if (size > RATES_UPLOAD_BODY_LIMIT) return;
    try { req.body = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; req._body = true; next(); } catch { req.body = undefined; res.statusCode = 400; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: { code: 'invalid', message: 'That request is not valid.', params: {} } })); }
  });
  req.on('error', (e) => next(e));
}
