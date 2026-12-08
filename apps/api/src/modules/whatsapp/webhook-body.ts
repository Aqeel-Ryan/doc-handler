import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Meta's webhook (round 4.3): the signature is over the RAW bytes, so POST /webhooks/whatsapp/:key keeps them (req.rawBody) and nothing else: the JSON is parsed by the controller only AFTER the signature passed (W3 review 4.3). Up to 3 MB (a batch can hold 1,000 updates); every
 * other route keeps the 1 MB JSON parser. No session is read here: the signature is the only proof (checked in the controller before anything in the body is used).
 */
export const WA_WEBHOOK_PATH = /^\/webhooks\/whatsapp\/[A-Za-z0-9_-]{24,128}\/?$/;
export const WA_WEBHOOK_LIMIT = 3 * 1024 * 1024;
type Req = IncomingMessage & { body?: unknown; rawBody?: Buffer; _body?: boolean; originalUrl?: string };

export function waWebhookBodyParser(req: Req, res: ServerResponse, next: (err?: unknown) => void): void {
  const path = (req.originalUrl ?? req.url ?? '').split('?')[0]!;
  if (req.method !== 'POST' || !WA_WEBHOOK_PATH.test(path)) return next();
  const refuse = (code: number) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: { code: code === 413 ? 'too_big' : 'invalid', message: code === 413 ? 'Too large.' : 'Not valid JSON.', params: {} } })); };
  if (Number(req.headers['content-length'] ?? 0) > WA_WEBHOOK_LIMIT) { refuse(413); req.destroy(); return; }
  const chunks: Buffer[] = [];
  let size = 0, over = false;
  req.on('data', (c: Buffer) => { size += c.length; if (size > WA_WEBHOOK_LIMIT) { over = true; chunks.length = 0; } else chunks.push(c); });
  req.on('end', () => {
    if (over) return refuse(413);
    const raw = Buffer.concat(chunks);
    req.rawBody = raw;
    req.body = {};   // not parsed here: the controller parses the raw bytes once the signature passed
    req._body = true;
    next();
  });
  req.on('error', (e) => next(e));
}
