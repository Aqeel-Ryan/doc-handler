/**
 * THE META STAND-IN (round 4.5; WHATSAPP-RECONCILE 4.5 item 2). A local fake of Meta's WhatsApp Cloud API, for the db tests and the browser stack ONLY: never in a production build (no file under apps/*\/src
 * or packages/*\/src imports it: tools/dev/meta-standin/standin.unit.test.ts), and it refuses to start when NODE_ENV=production. Nothing is submitted to Meta and nothing leaves the machine.
 *
 * It is written from Meta's documented shapes, on its own (it imports nothing of the code it tests, except the template words the order fixed, to load them as "submitted"), so the code and the stand-in can
 * disagree. What it fakes [shapes verified on Meta's pages 5 Dec 2026, WHATSAPP-INBOX 4.5 and 15; the error codes are Meta's published ones; what a real number does is listed in END-CHECKLIST 10.13]:
 *   Graph API (under /v<n>.<m>/, every call needs "Authorization: Bearer <the line's token>", else 401 code 190):
 *     POST /<phone number id>/messages     text, interactive reply buttons (with a document header), templates (body parameters, document header, quick-reply payloads). Checked as Meta checks:
 *                                           a template must exist on the account, in that language, APPROVED (132001, 132015 paused, 132016 disabled), with the right number of parameters (132000)
 *                                           and its document header (132012); three reply buttons at most, titles of 20 characters (131009). A message that is not a template, to a number whose
 *                                           24-hour window is closed, is accepted (200) and then FAILS by a status webhook, code 131047, as Meta does.
 *     POST /<phone number id>/media         a file upload (multipart: messaging_product, type, file); answers its media id.
 *     GET  /<media id>                      the file's lookup: a SHORT-LIVED address on the stand-in's lookaside path (5 minutes; media_ttl_seconds), its type, size and sha256.
 *     GET  /whatsapp_business/attachments/  the download: the line's token again, the address unexpired and unaltered (hash), else 404.
 *     GET  /<waba id>/message_templates     the account's templates with status, category, language and quality_score, in pages (limit, after).
 *     GET  /<phone number id>               the number: display_phone_number, verified_name, quality_rating, messaging_limit_tier.
 *   Webhooks, SIGNED with the line's app secret (X-Hub-Signature-256: sha256=<HMAC of the raw body>), posted to the line's webhook address:
 *     messages (text, image, document, audio/voice, button and interactive taps, edits, revokes), statuses (sent, delivered, read, failed with errors), message_template_status_update,
 *     template_category_update, message_template_quality_update, account_update. A line's webhook handshake (hub.mode, hub.verify_token, hub.challenge) is made when the line is set up.
 *   Control (/__standin/*, no auth: a test drives it): lines, templates (approve, reject, re-classify, rate, pause: each sends its webhook), inbound messages and taps, statuses, account events,
 *   the outbox of what MARSA sent, and reset. The client in ./client.ts wraps these.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface StandinLine {
  phoneNumberId: string; wabaId: string; token: string; appSecret: string; webhookUrl: string | null; verifyToken: string | null;
  displayPhone: string; verifiedName: string; quality: 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN'; tier: string;
}
export interface StandinTemplate {
  wabaId: string; name: string; language: string; category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION'; status: 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED' | 'DISABLED';
  quality: 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN'; body: string; header: 'DOCUMENT' | null; buttons: string[]; id: string;
}
export interface SentMessage {
  wamid: string; phoneNumberId: string; to: string; type: 'text' | 'interactive' | 'template'; at: number;
  text: string | null; buttons: Array<{ id: string; title: string }>; document: { mediaId: string; filename: string; sha256: string | null } | null;
  template: { name: string; language: string; category: string; params: string[]; payloads: string[] } | null; raw: unknown; failed: number | null;
}
interface Media { id: string; phoneNumberId: string; bytes: Buffer; mime: string; filename: string | null }
export interface WebhookResult { status: number; body: string }

export interface MetaStandin {
  /** e.g. http://127.0.0.1:4118 */ url: string;
  /** the Graph base the code is pointed at (WA_GRAPH_BASE): url + '/v27.0' */ graph: string;
  /** the host:port, for WA_MEDIA_HOSTS */ host: string;
  lines: Map<string, StandinLine>; templates: StandinTemplate[]; sent: SentMessage[]; media: Map<string, Media>; webhooks: Array<{ phoneNumberId: string; field: string; status: number }>;
  close(): Promise<void>;
}

const VERSION = /^\/v\d{1,3}\.\d{1,2}\//;
export const STANDIN_VERSION = 'v27.0';
/** Tiny files the inbound helpers send: a 1x1 JPEG, an Ogg voice note header, a one-page PDF. */
export const SAMPLE_FILES: Record<'photo' | 'voice' | 'pdf', { bytes: Buffer; mime: string; filename: string | null }> = {
  photo: { bytes: Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64'), mime: 'image/jpeg', filename: null },
  voice: { bytes: Buffer.concat([Buffer.from('OggS'), Buffer.alloc(60)]), mime: 'audio/ogg', filename: null },
  pdf: { bytes: Buffer.from('%PDF-1.4\n% stand-in document\n%%EOF'), mime: 'application/pdf', filename: 'document.pdf' },
};

export async function startMetaStandin(o: { port?: number; host?: string; mediaTtlSeconds?: number; env?: NodeJS.ProcessEnv } = {}): Promise<MetaStandin> {
  if ((o.env ?? process.env).NODE_ENV === 'production') throw new Error('The Meta stand-in is for tests only: it is refused when NODE_ENV=production.');
  const lines = new Map<string, StandinLine>();
  const templates: StandinTemplate[] = [];
  const sent: SentMessage[] = [];
  const media = new Map<string, Media>();
  const lastInbound = new Map<string, number>();   // `${phoneNumberId}:${from}` -> ms
  const webhooks: MetaStandin['webhooks'] = [];
  const urlSecret = randomBytes(16);
  const ttl = (o.mediaTtlSeconds ?? 300) * 1000;
  let seq = 0;
  const now = () => Date.now();
  const wamid = () => `wamid.STANDIN${Buffer.from(`${now()}:${++seq}:${randomBytes(4).toString('hex')}`).toString('base64url')}`;
  const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

  const server = http.createServer((req, res) => { handle(req, res).catch((e) => send(res, 500, { error: { message: String(e instanceof Error ? e.message : e), type: 'StandinError', code: 1 } })); });
  await new Promise<void>((resolve) => server.listen(o.port ?? 0, o.host ?? '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const host = `${o.host ?? '127.0.0.1'}:${addr.port}`;
  const url = `http://${host}`;

  function send(res: ServerResponse, status: number, body: unknown) { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); }
  const graphError = (res: ServerResponse, status: number, code: number, message: string, type = 'OAuthException') => send(res, status, { error: { message, type, code, fbtrace_id: `standin${seq}` } });
  async function bodyOf(req: IncomingMessage, limit = 120 * 1024 * 1024): Promise<Buffer> {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const c of req) { size += (c as Buffer).length; if (size > limit) throw new Error('too large'); parts.push(c as Buffer); }
    return Buffer.concat(parts);
  }
  const bearer = (req: IncomingMessage) => /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1] ?? null;
  const lineByToken = (token: string | null) => [...lines.values()].find((l) => token && l.token === token) ?? null;

  /** Signs and posts one webhook body to a line, as Meta does. */
  async function deliver(line: StandinLine, value: Record<string, unknown>, field: string, entryId?: string): Promise<WebhookResult> {
    if (!line.webhookUrl) return { status: 0, body: 'no webhook address' };
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: entryId ?? line.wabaId, time: Math.floor(now() / 1000), changes: [{ value, field }] }] });
    const sig = `sha256=${createHmac('sha256', line.appSecret).update(raw).digest('hex')}`;
    const r = await fetch(line.webhookUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig, 'user-agent': 'facebookexternalua' }, body: raw });
    const text = await r.text();
    webhooks.push({ phoneNumberId: line.phoneNumberId, field, status: r.status });
    return { status: r.status, body: text };
  }
  const metadata = (l: StandinLine) => ({ display_phone_number: l.displayPhone.replace(/\D+/g, ''), phone_number_id: l.phoneNumberId });
  function statusValue(l: StandinLine, m: { wamid: string; to: string }, status: string, error?: { code: number; title: string }) {
    return { messaging_product: 'whatsapp', metadata: metadata(l), statuses: [{ id: m.wamid, status, timestamp: String(Math.floor(now() / 1000)), recipient_id: m.to, ...(error ? { errors: [{ code: error.code, title: error.title, message: error.title, error_data: { details: error.title } }] } : {}) }] };
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const u = new URL(req.url ?? '/', url);
    if (u.pathname.startsWith('/__standin/')) return control(req, res, u);
    if (u.pathname === '/whatsapp_business/attachments/' || u.pathname === '/whatsapp_business/attachments') return download(req, res, u);
    if (!VERSION.test(u.pathname)) return graphError(res, 404, 803, 'Unknown path', 'GraphMethodException');
    const parts = u.pathname.replace(VERSION, '').split('/').filter(Boolean);
    const token = bearer(req);
    if (!lineByToken(token)) return graphError(res, 401, 190, 'Invalid OAuth access token - Cannot parse access token');
    if (req.method === 'POST' && parts.length === 2 && parts[1] === 'messages') return messages(req, res, parts[0]!, token!);
    if (req.method === 'POST' && parts.length === 2 && parts[1] === 'media') return upload(req, res, parts[0]!, token!);
    if (req.method === 'GET' && parts.length === 2 && parts[1] === 'message_templates') return templateList(res, u, parts[0]!, token!);
    if (req.method === 'GET' && parts.length === 1) {
      const m = media.get(parts[0]!);
      if (m) {
        if (lines.get(m.phoneNumberId)?.token !== token) return graphError(res, 400, 100, 'Unsupported get request.', 'GraphMethodException');
        const exp = now() + ttl;
        const hash = createHmac('sha256', urlSecret).update(`${m.id}:${exp}`).digest('hex');
        return send(res, 200, { messaging_product: 'whatsapp', url: `${url}/whatsapp_business/attachments/?mid=${encodeURIComponent(m.id)}&ext=${exp}&hash=${hash}`, mime_type: m.mime, sha256: sha(m.bytes), file_size: String(m.bytes.length), id: m.id });
      }
      const l = lines.get(parts[0]!);
      if (l) {
        if (l.token !== token) return graphError(res, 400, 100, 'Unsupported get request.', 'GraphMethodException');
        return send(res, 200, { display_phone_number: l.displayPhone, verified_name: l.verifiedName, quality_rating: l.quality, messaging_limit_tier: l.tier, code_verification_status: 'VERIFIED', name_status: 'APPROVED', id: l.phoneNumberId });
      }
      return graphError(res, 400, 100, `Unsupported get request. Object with ID '${parts[0]}' does not exist`, 'GraphMethodException');
    }
    return graphError(res, 400, 100, 'Unsupported request', 'GraphMethodException');
  }

  function download(req: IncomingMessage, res: ServerResponse, u: URL) {
    const id = u.searchParams.get('mid') ?? '', exp = Number(u.searchParams.get('ext')), hash = u.searchParams.get('hash') ?? '';
    const m = media.get(id);
    const want = createHmac('sha256', urlSecret).update(`${id}:${exp}`).digest();
    const got = Buffer.from(hash, 'hex');
    if (!m || got.length !== want.length || !timingSafeEqual(got, want) || !(exp > now())) { res.statusCode = 404; return res.end(); }
    if (lines.get(m.phoneNumberId)?.token !== bearer(req)) { res.statusCode = 401; return res.end(); }
    res.statusCode = 200;
    res.setHeader('content-type', m.mime);
    res.setHeader('content-length', String(m.bytes.length));
    res.end(m.bytes);
  }

  async function upload(req: IncomingMessage, res: ServerResponse, pnid: string, token: string) {
    const l = lines.get(pnid);
    if (!l || l.token !== token) return graphError(res, 400, 100, 'Invalid parameter', 'OAuthException');
    const raw = await bodyOf(req);
    let form: FormData;
    try { form = await new Request('http://standin/upload', { method: 'POST', headers: { 'content-type': String(req.headers['content-type'] ?? '') }, body: raw }).formData(); }
    catch { return graphError(res, 400, 100, 'Param file must be a file with one of the following types', 'OAuthException'); }
    const file = form.get('file');
    if (form.get('messaging_product') !== 'whatsapp' || !(file instanceof Blob)) return graphError(res, 400, 100, 'The parameter messaging_product is required.', 'OAuthException');
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.length > 100 * 1024 * 1024) return graphError(res, 400, 131052, 'Media upload error: file too large');
    const id = String(1_000_000_000_000 + ++seq);
    media.set(id, { id, phoneNumberId: pnid, bytes, mime: String(form.get('type') ?? file.type ?? 'application/octet-stream'), filename: (file as File).name ?? null });
    return send(res, 200, { id });
  }

  function templateList(res: ServerResponse, u: URL, waba: string, token: string) {
    if (![...lines.values()].some((l) => l.wabaId === waba && l.token === token)) return graphError(res, 400, 100, `Unsupported get request. Object with ID '${waba}' does not exist`, 'GraphMethodException');
    const all = templates.filter((t) => t.wabaId === waba);
    const limit = Math.min(100, Math.max(1, Number(u.searchParams.get('limit') ?? 25) || 25));
    const start = Number(Buffer.from(u.searchParams.get('after') ?? '', 'base64url').toString() || 0) || 0;
    const page = all.slice(start, start + limit);
    const next = start + limit < all.length ? Buffer.from(String(start + limit)).toString('base64url') : null;
    return send(res, 200, {
      data: page.map((t) => ({ name: t.name, language: t.language, status: t.status, category: t.category, id: t.id, quality_score: { score: t.quality, date: Math.floor(now() / 1000) } })),
      paging: { cursors: { before: Buffer.from(String(start)).toString('base64url'), after: next ?? Buffer.from(String(all.length)).toString('base64url') }, ...(next ? { next: `${url}/${STANDIN_VERSION}/${waba}/message_templates?limit=${limit}&after=${next}` } : {}) },
    });
  }

  async function messages(req: IncomingMessage, res: ServerResponse, pnid: string, token: string) {
    const l = lines.get(pnid);
    if (!l || l.token !== token) return graphError(res, 400, 100, `Unsupported post request. Object with ID '${pnid}' does not exist`, 'GraphMethodException');
    let b: Record<string, any>;
    try { b = JSON.parse((await bodyOf(req, 1024 * 1024)).toString('utf8')); } catch { return graphError(res, 400, 100, 'Invalid JSON', 'OAuthException'); }
    if (b.messaging_product !== 'whatsapp') return graphError(res, 400, 100, 'The parameter messaging_product is required.');
    const to = typeof b.to === 'string' && /^\+?\d{6,20}$/.test(b.to) ? b.to.replace(/^\+/, '') : null;
    if (!to) return graphError(res, 400, 100, 'Invalid parameter: to');
    const out: SentMessage = { wamid: wamid(), phoneNumberId: pnid, to, type: b.type, at: now(), text: null, buttons: [], document: null, template: null, raw: b, failed: null };
    const docOf = (d: any) => { const m = d && typeof d.id === 'string' ? media.get(d.id) : undefined; return m && m.phoneNumberId === pnid ? { mediaId: m.id, filename: String(d.filename ?? m.filename ?? ''), sha256: sha(m.bytes) } : null; };
    if (b.type === 'text') {
      const body = b.text?.body;
      if (typeof body !== 'string' || !body.length || body.length > 4096) return graphError(res, 400, 131009, 'Parameter value is not valid: text.body');
      out.text = body;
    } else if (b.type === 'interactive') {
      const i = b.interactive ?? {};
      const btns = i.action?.buttons;
      if (i.type !== 'button' || !Array.isArray(btns) || btns.length < 1 || btns.length > 3) return graphError(res, 400, 131009, 'Parameter value is not valid: interactive.action.buttons');
      const titles = new Set<string>(), ids = new Set<string>();
      for (const x of btns) {
        const id = x?.reply?.id, title = x?.reply?.title;
        if (x?.type !== 'reply' || typeof id !== 'string' || !id.length || id.length > 256 || typeof title !== 'string' || !title.length || title.length > 20 || titles.has(title) || ids.has(id)) return graphError(res, 400, 131009, 'Parameter value is not valid: button');
        titles.add(title); ids.add(id);
      }
      const text = i.body?.text;
      if (typeof text !== 'string' || !text.length || text.length > 1024) return graphError(res, 400, 131009, 'Parameter value is not valid: interactive.body.text');
      if (i.header) {
        if (i.header.type !== 'document') return graphError(res, 400, 131009, 'Parameter value is not valid: header');
        out.document = docOf(i.header.document);
        if (!out.document) return graphError(res, 400, 131053, 'Media upload error: the media id is not valid');
      }
      out.text = text;
      out.buttons = btns.map((x: any) => ({ id: x.reply.id, title: x.reply.title }));
    } else if (b.type === 'template') {
      const t = b.template ?? {};
      const tpl = templates.find((x) => x.wabaId === l.wabaId && x.name === t.name && x.language === t.language?.code);
      if (!tpl) return graphError(res, 404, 132001, 'Template name does not exist in the translation');
      if (tpl.status === 'PAUSED') return graphError(res, 400, 132015, 'Template is paused');
      if (tpl.status === 'DISABLED') return graphError(res, 400, 132016, 'Template is disabled');
      if (tpl.status !== 'APPROVED') return graphError(res, 404, 132001, 'Template name does not exist in the translation');
      const comps: any[] = Array.isArray(t.components) ? t.components : [];
      const bodyParams = (comps.find((c) => c.type === 'body')?.parameters ?? []) as any[];
      const want = new Set(tpl.body.match(/\{\{\d+\}\}/g) ?? []).size;
      if (bodyParams.length !== want || bodyParams.some((p) => p?.type !== 'text' || typeof p.text !== 'string' || !p.text.length || /[\n\t]| {5,}/.test(p.text))) return graphError(res, 400, 132000, 'Number of parameters does not match the expected number of params');
      const header = comps.find((c) => c.type === 'header');
      if (tpl.header === 'DOCUMENT') {
        out.document = header ? docOf(header.parameters?.[0]?.document) : null;
        if (!out.document || header.parameters?.[0]?.type !== 'document') return graphError(res, 400, 132012, 'Parameter format does not match format in the created template');
      } else if (header) return graphError(res, 400, 132012, 'Parameter format does not match format in the created template');
      const buttons = comps.filter((c) => c.type === 'button');
      const payloads: string[] = [];
      for (const c of buttons) {
        const idx = Number(c.index);
        if (c.sub_type !== 'quick_reply' || !Number.isInteger(idx) || idx < 0 || idx >= tpl.buttons.length || c.parameters?.[0]?.type !== 'payload' || typeof c.parameters[0].payload !== 'string') return graphError(res, 400, 132012, 'Parameter format does not match format in the created template');
        payloads[idx] = c.parameters[0].payload;
      }
      out.template = { name: tpl.name, language: tpl.language, category: tpl.category, params: bodyParams.map((p) => p.text), payloads };
      out.text = tpl.body.replace(/\{\{(\d+)\}\}/g, (_m, n: string) => bodyParams[Number(n) - 1]?.text ?? '');
    } else return graphError(res, 400, 131051, 'Unsupported message type');
    sent.push(out);
    send(res, 200, { messaging_product: 'whatsapp', contacts: [{ input: b.to, wa_id: to }], messages: [{ id: out.wamid, ...(b.type === 'template' ? { message_status: 'accepted' } : {}) }] });
    // a session message outside the customer's 24-hour window: accepted, then failed by webhook (Meta's 131047)
    const last = lastInbound.get(`${pnid}:${to}`);
    if (b.type !== 'template' && (!last || now() - last > 24 * 3_600_000)) {
      out.failed = 131047;
      setTimeout(() => { void deliver(l, statusValue(l, out, 'failed', { code: 131047, title: 'Re-engagement message' }), 'messages').catch(() => undefined); }, 150);
    }
  }

  async function control(req: IncomingMessage, res: ServerResponse, u: URL) {
    const b = req.method === 'POST' ? JSON.parse((await bodyOf(req, 5 * 1024 * 1024)).toString('utf8') || '{}') as Record<string, any> : {};
    const path = u.pathname.replace('/__standin/', '');
    const lineOf = (pnid: unknown) => { const l = lines.get(String(pnid)); if (!l) throw new Error(`no line ${String(pnid)}`); return l; };
    if (path === 'reset') { lines.clear(); templates.length = 0; sent.length = 0; media.clear(); lastInbound.clear(); webhooks.length = 0; return send(res, 200, { ok: true }); }
    if (path === 'lines' && req.method === 'POST') {
      const l: StandinLine = {
        phoneNumberId: String(b.phoneNumberId), wabaId: String(b.wabaId), token: String(b.token), appSecret: String(b.appSecret), webhookUrl: b.webhookUrl ?? null, verifyToken: b.verifyToken ?? null,
        displayPhone: b.displayPhone ?? '+974 4444 0000', verifiedName: b.verifiedName ?? 'Gulf Example Freight', quality: b.quality ?? 'GREEN', tier: b.tier ?? 'TIER_250',
      };
      lines.set(l.phoneNumberId, l);
      // Meta's handshake when a webhook address is set: GET with hub.mode, hub.verify_token and hub.challenge; the answer must be the challenge
      let handshake: string | null = null;
      if (l.webhookUrl && l.verifyToken) {
        const challenge = randomBytes(9).toString('base64url');
        const r = await fetch(`${l.webhookUrl}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(l.verifyToken)}&hub.challenge=${challenge}`);
        handshake = r.status === 200 && (await r.text()) === challenge ? 'ok' : `failed (${r.status})`;
      }
      return send(res, 200, { ok: true, handshake });
    }
    if (path === 'lines' && req.method === 'GET') return send(res, 200, { lines: [...lines.values()].map((l) => ({ ...l, token: '(set)', appSecret: '(set)' })) });
    if (path === 'number') { const l = lineOf(b.phoneNumberId); Object.assign(l, { ...(b.quality ? { quality: b.quality } : {}), ...(b.tier ? { tier: b.tier } : {}), ...(b.verifiedName ? { verifiedName: b.verifiedName } : {}) }); return send(res, 200, { ok: true }); }
    if (path === 'templates' && req.method === 'POST') {
      // one template, created or changed; each change Meta reports is sent to every line of the account (notify: false = silent, as a template Meta changed without a webhook)
      const got: WebhookResult[] = [];
      for (const t of (Array.isArray(b.templates) ? b.templates : [b]) as Array<Record<string, any>>) {
        const was = templates.find((x) => x.wabaId === String(t.wabaId) && x.name === t.name && x.language === (t.language ?? 'en'));
        const next: StandinTemplate = { wabaId: String(t.wabaId), name: String(t.name), language: t.language ?? 'en', category: t.category ?? was?.category ?? 'UTILITY', status: t.status ?? was?.status ?? 'PENDING', quality: t.quality ?? was?.quality ?? 'UNKNOWN', body: t.body ?? was?.body ?? '', header: t.header === undefined ? (was?.header ?? null) : t.header, buttons: t.buttons ?? was?.buttons ?? [], id: was?.id ?? String(2_000_000_000_000 + ++seq) };
        const before = was ? { status: was.status, category: was.category, quality: was.quality } : null;
        if (was) Object.assign(was, next); else templates.push(next);
        if (t.notify === false) continue;
        for (const l of [...lines.values()].filter((x) => x.wabaId === next.wabaId)) {
          const base = { message_template_id: Number(next.id), message_template_name: next.name, message_template_language: next.language };
          if (!before || before.status !== next.status) got.push(await deliver(l, { event: next.status, ...base, reason: next.status === 'REJECTED' ? 'INVALID_FORMAT' : 'NONE', message_template_category: next.category }, 'message_template_status_update'));
          if (before && before.category !== next.category) got.push(await deliver(l, { ...base, previous_category: before.category, new_category: next.category }, 'template_category_update'));
          if (before && before.quality !== next.quality) got.push(await deliver(l, { ...base, previous_quality_score: before.quality, new_quality_score: next.quality }, 'message_template_quality_update'));
        }
      }
      return send(res, 200, { ok: true, webhooks: got });
    }
    if (path === 'templates' && req.method === 'GET') return send(res, 200, { templates });
    if (path === 'inbound') {
      // a customer's (or a staff member's) message to the line, as Meta delivers it
      const l = lineOf(b.phoneNumberId);
      const from = String(b.from);
      const id = b.wamid ?? wamid();
      const m: Record<string, any> = { from, id, timestamp: String(Math.floor((b.at ?? now()) / 1000)) };
      if (b.context) m.context = { from: l.displayPhone.replace(/\D+/g, ''), id: b.context };
      const fileOf = (f: any): Media => {
        const s = typeof f === 'string' ? SAMPLE_FILES[f as 'photo' | 'voice' | 'pdf'] : { bytes: Buffer.from(String(f?.base64 ?? ''), 'base64'), mime: String(f?.mime ?? 'application/octet-stream'), filename: f?.filename ?? null };
        if (!s) throw new Error('no such sample file');
        const mid = String(b.mediaId ?? 3_000_000_000_000 + ++seq);
        const x: Media = { id: mid, phoneNumberId: l.phoneNumberId, bytes: Buffer.from(s.bytes), mime: s.mime, filename: s.filename };
        media.set(mid, x);
        return x;
      };
      switch (b.type ?? 'text') {
        case 'text': m.type = 'text'; m.text = { body: String(b.text ?? '') }; break;
        case 'image': { const f = fileOf(b.file ?? 'photo'); m.type = 'image'; m.image = { id: f.id, mime_type: f.mime, sha256: sha(f.bytes), ...(b.caption ? { caption: b.caption } : {}) }; break; }
        case 'document': { const f = fileOf(b.file ?? 'pdf'); m.type = 'document'; m.document = { id: f.id, mime_type: f.mime, sha256: sha(f.bytes), filename: f.filename ?? 'file', ...(b.caption ? { caption: b.caption } : {}) }; break; }
        case 'voice': case 'audio': { const f = fileOf(b.file ?? 'voice'); m.type = 'audio'; m.audio = { id: f.id, mime_type: 'audio/ogg; codecs=opus', sha256: sha(f.bytes), voice: b.type === 'voice' }; break; }
        case 'button': m.type = 'button'; m.button = { payload: String(b.payload), text: String(b.text ?? '') }; break;
        case 'interactive': m.type = 'interactive'; m.interactive = { type: 'button_reply', button_reply: { id: String(b.buttonId), title: String(b.title ?? '') } }; break;
        case 'edit': m.type = 'edit'; m.edit = { original_message_id: String(b.original), message: { type: 'text', text: { body: String(b.text ?? '') } } }; break;
        case 'revoke': m.type = 'revoke'; m.revoke = { original_message_id: String(b.original) }; break;
        default: throw new Error('unknown inbound type');
      }
      if (!['edit', 'revoke'].includes(b.type)) lastInbound.set(`${l.phoneNumberId}:${from}`, b.at ?? now());
      const value = { messaging_product: 'whatsapp', metadata: metadata(l), contacts: [{ profile: { name: String(b.profileName ?? 'Stand-in Person') }, wa_id: from }], messages: [m] };
      const r = await deliver(l, value, 'messages');
      return send(res, 200, { wamid: id, mediaId: m.image?.id ?? m.document?.id ?? m.audio?.id ?? null, webhook: r });
    }
    if (path === 'status') {
      const m = sent.find((x) => x.wamid === b.wamid);
      if (!m) throw new Error('no such sent message');
      const l = lineOf(m.phoneNumberId);
      return send(res, 200, { webhook: await deliver(l, statusValue(l, m, String(b.status), b.error), 'messages') });
    }
    if (path === 'account') {
      const l = lineOf(b.phoneNumberId);
      return send(res, 200, { webhook: await deliver(l, { phone_number: l.displayPhone.replace(/\D+/g, ''), event: String(b.event ?? 'ACCOUNT_RESTRICTION'), ...(b.restriction ? { restriction_info: [{ restriction_type: b.restriction, expiration: Math.floor(now() / 1000) + 86_400 }] } : {}) }, 'account_update') });
    }
    if (path === 'window') { lastInbound.set(`${String(b.phoneNumberId)}:${String(b.from)}`, Number(b.at ?? now())); return send(res, 200, { ok: true }); }
    if (path === 'outbox') {
      const to = u.searchParams.get('to'), pnid = u.searchParams.get('phoneNumberId');
      return send(res, 200, { messages: sent.filter((m) => (!to || m.to === to) && (!pnid || m.phoneNumberId === pnid)) });
    }
    if (path === 'webhooks') return send(res, 200, { webhooks });
    return send(res, 404, { error: 'unknown control path' });
  }

  return {
    url, graph: `${url}/${STANDIN_VERSION}`, host, lines, templates, sent, media, webhooks,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}
