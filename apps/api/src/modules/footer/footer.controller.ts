import { createHash, randomUUID } from 'node:crypto';
import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { withTenant, type Tx } from '@spot/db';
import { shrinkLogo } from './logo-shrink.ts';
import { audit, FOOTER_LINE_MAX, FOOTER_LINES_MAX, LOGO_CID, renderFooter, cleanLines, logoRefOf, type FooterRow } from '@spot/kernel';
import { cleanFooterHtml, FooterHtmlTooBig, FOOTER_HTML_INPUT_MAX, FOOTER_HTML_MAX, inspectLogo, LOGO_MAX_BYTES, LOGO_MAX_HEIGHT, LOGO_MAX_WIDTH, LogoError, reportTotal, type FooterCleanReport, type LogoInfo } from '@spot/mail';
import type { ObjectStore } from '@spot/storage';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { guardedStore } from '../../common/storage.ts';
import { parse } from '../../common/zod.ts';
import { storeFor } from '../send/doors.ts';
import { FOOTER_TEXT } from './footer.strings.ts';

/**
 * THE FOOTER (DECISIONS 36; step 3c part 2): each coordinator's OWN email footer, set up on /account/footer. Every route here is the signed-in person's own: the row is looked up by THEIR user id (and the
 * company's row-level security), there is no id in any path, so no one can name another person's footer. A person who has no footer page (the Admin, the Owner who is not also a coordinator, a manager) gets 404 on every
 * route, as does everything outside the coordinator's own. Nothing is sent, and no mail is read or changed here.
 *
 *   GET    /me/footer           the footer as saved (lines, cleaned HTML, the logo as a data URL for display, the version)
 *   PUT    /me/footer           change the mode, the lines or the HTML (raw HTML is cleaned by the mail HTML cleaner; a PNG/JPEG picture inside it becomes the logo); answers what was removed
 *   POST   /me/footer/logo      a PNG or JPEG of at most 150 KB and 600 x 200 pixels: sniffed from the bytes, scanned (fail closed), kept in the private object store under the person
 *   DELETE /me/footer/logo      takes the logo away
 *   DELETE /me/footer           removes the footer (the row is kept empty so the version only ever goes up: a draft made with an older version is always told to read again)
 *   POST   /me/footer/preview   what an UNSAVED footer would look like: the sanitised HTML, the plain-text part, the logo as a data URL, and what was removed
 * Every change that really changes something raises `version` by one and writes the audit line `footer.updated` (the version and which parts changed; never the footer's words).
 */
const LINE_CAP = 2000;
const putSchema = z.object({
  mode: z.enum(['lines', 'html']).optional(),
  lines: z.array(z.string().max(LINE_CAP)).max(40).optional(),
  html: z.string().max(FOOTER_HTML_INPUT_MAX + 1000).optional(),
}).strict();
/** The preview also takes what the person has staged but not saved: a picture chosen as the logo (base64), or the logo taken away. */
const previewSchema = putSchema.extend({ logoData: z.string().max(7_200_000).optional(), dropLogo: z.boolean().optional() }).strict();
const logoSchema = z.object({ name: z.string().max(255).optional(), data: z.string().min(1).max(7_200_000) }).strict();   // up to 5 MB as base64; shrunk to 600 x 200 and 150 KB on arrival (logo-shrink.ts)

export interface FooterDto {
  exists: boolean; mode: 'lines' | 'html'; lines: string[]; html: string;
  logo: { type: string; width: number; height: number; bytes: number; dataUrl: string | null } | null;
  version: number; updatedAt: Date | null;
  caps: { lines: number; lineChars: number; htmlChars: number; htmlInputChars: number; logoBytes: number; logoWidth: number; logoHeight: number; logoTypes: string[] };
}
const CAPS: FooterDto['caps'] = { lines: FOOTER_LINES_MAX, lineChars: FOOTER_LINE_MAX, htmlChars: FOOTER_HTML_MAX, htmlInputChars: FOOTER_HTML_INPUT_MAX, logoBytes: LOGO_MAX_BYTES, logoWidth: LOGO_MAX_WIDTH, logoHeight: LOGO_MAX_HEIGHT, logoTypes: ['image/png', 'image/jpeg'] };

type Row = FooterRow & { updated_at: Date };
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const dataUrl = (type: string, b: Uint8Array) => `data:${type};base64,${Buffer.from(b).toString('base64')}`;

const quoteTemplateSchema = z.object({ priceNote: z.string().max(200), conditions: z.string().max(3000), excluded: z.string().max(2000), note: z.string().max(1000), closing: z.string().max(500) }).strict();

@Controller('me/footer')
export class FooterController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** Only a coordinator (or an Owner the Admin marked as also a coordinator) has a footer page; everyone else: 404, the Admin, the Owner and a manager included. */
  private may(req: AuthedRequest): void { if (!can({ role: req.session.role, alsoCoordinator: req.session.alsoCoordinator }, 'footer.own')) throw notFound(); }
  private store(): ObjectStore | null { const s = storeFor(this.deps); return s ? guardedStore(s) : null; }
  private run = <T>(req: AuthedRequest, f: (tx: Tx) => Promise<T>) => withTenant(this.deps.db, req.tenantId, f);

  private async rowOf(tx: Tx, userId: string, lock = false): Promise<Row | null> {
    return ((await tx.query(`SELECT * FROM user_footer WHERE user_id = $1${lock ? ' FOR UPDATE' : ''}`, [userId])).rows[0] ?? null) as Row | null;
  }

  private async dto(row: Row | null): Promise<FooterDto> {
    if (!row) return { exists: false, mode: 'lines', lines: [], html: '', logo: null, version: 0, updatedAt: null, caps: CAPS };
    const ref = logoRefOf(row);
    let url: string | null = null;
    if (ref) { const s = this.store(); if (s) url = await s.get(ref.key).then((b) => dataUrl(ref.type, b)).catch(() => null); }
    return {
      exists: renderFooter({ ...row, logo: ref }) !== null, mode: row.mode, lines: row.text_lines, html: row.html_clean,
      logo: ref ? { type: ref.type, width: ref.width, height: ref.height, bytes: ref.bytes, dataUrl: url } : null, version: row.version, updatedAt: row.updated_at, caps: CAPS,
    };
  }

  /** The words this person prints on their own quotation PDF (decision 82). Theirs alone: no id in the path. */
  @Get('quote-template')
  async quoteTemplate(@Req() req: AuthedRequest) {
    this.may(req);
    const r = await this.run(req, async (tx) => (await tx.query(`SELECT price_note, conditions, excluded, note, closing FROM user_quote_template WHERE user_id = $1`, [req.session.id])).rows[0]);
    return { priceNote: r?.price_note ?? '', conditions: r?.conditions ?? '', excluded: r?.excluded ?? '', note: r?.note ?? '', closing: r?.closing ?? '' };
  }

  @Put('quote-template')
  async saveQuoteTemplate(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.may(req);
    const b = parse(quoteTemplateSchema, body);
    await this.run(req, async (tx) => {
      await tx.query(`INSERT INTO user_quote_template (tenant_id, user_id, price_note, conditions, excluded, note, closing) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)
        ON CONFLICT (tenant_id, user_id) DO UPDATE SET price_note = $2, conditions = $3, excluded = $4, note = $5, closing = $6, updated_at = now()`, [req.session.id, b.priceNote.trim(), b.conditions.trim(), b.excluded.trim(), b.note.trim(), b.closing.trim()]);
      await audit(tx, { actor: req.actor, action: 'quote_template.updated', entity: 'user_quote_template', entityId: req.session.id, data: {} });
    });
    return this.quoteTemplate(req);
  }

  @Get()
  async get(@Req() req: AuthedRequest) {
    this.may(req);
    return this.dto(await this.run(req, (tx) => this.rowOf(tx, req.session.id)));
  }

  /** Checks a picture's bytes (type from the bytes, size, pixels), scans it (no scanner or no answer: refused, nothing kept) and keeps it in the private store under the person. Returns the stored object's facts. */
  private async keepLogo(req: AuthedRequest, bytes: Uint8Array): Promise<{ key: string; sha256: string; info: LogoInfo }> {
    let info: LogoInfo;
    try { bytes = await shrinkLogo(bytes); info = inspectLogo(bytes); } catch (e) {
      if (e instanceof LogoError) throw new Coded(e.code === 'too_big' ? 413 : 422, e.code === 'too_big' ? 'too_big' : `logo_${e.code}`, ({ empty: FOOTER_TEXT.logoEmpty, type: FOOTER_TEXT.logoType, too_big: FOOTER_TEXT.logoTooBig, too_large_pixels: FOOTER_TEXT.logoPixels, bad_image: FOOTER_TEXT.logoBad })[e.code]);
      throw e;
    }
    const scan = await this.deps.scanner?.scan(bytes).catch(() => null);
    if (!scan) throw new Coded(503, 'scan_unavailable', FOOTER_TEXT.scanUnavailable);
    if (!scan.clean) throw new Coded(422, 'refused_malware', FOOTER_TEXT.scanRefused);
    const store = this.store();
    if (!store) throw new Coded(503, 'storage_down', FOOTER_TEXT.noStorage);
    // a new key for every picture: a draft that took the old one is told to read again (the version goes up) and is never half pointed at a changed object
    const key = `footers/${req.tenantId}/${req.session.id}/${randomUUID()}.${info.type === 'image/png' ? 'png' : 'jpg'}`;
    await store.put(key, bytes, info.type);
    return { key, sha256: sha(bytes), info };
  }

  private purge(key: string | null | undefined): void {
    const s = key ? this.store() : null;
    if (s && key) void s.purge(key).catch(() => undefined);   // best effort; a leftover private object is harmless
  }

  /** Cleans raw HTML for this person; the picture inside it (if any) is kept as the logo. */
  private cleanHtml(raw: string) {
    if (raw.length > FOOTER_HTML_INPUT_MAX) throw new Coded(413, 'too_big', FOOTER_TEXT.htmlTooLong);
    try { return cleanFooterHtml(raw); } catch (e) { if (e instanceof FooterHtmlTooBig) throw new Coded(422, 'footer_too_big', FOOTER_TEXT.htmlTooBig); throw e; }
  }

  @Put()
  async put(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.may(req);
    const b = parse(putSchema, body);
    if (b.mode === undefined && b.lines === undefined && b.html === undefined) throw new Coded(422, 'nothing_to_save', FOOTER_TEXT.nothingToSave);
    if (b.lines && b.lines.filter((l) => l.trim()).length > FOOTER_LINES_MAX) throw new Coded(422, 'too_many_lines', FOOTER_TEXT.tooManyLines);
    const cleaned = b.html !== undefined && b.html.trim() ? this.cleanHtml(b.html) : null;
    const logoFromHtml = cleaned?.logo ? await this.keepLogo(req, cleaned.logo.bytes) : null;
    const orphan: string[] = [];
    const out = await this.run(req, async (tx) => {
      const cur = await this.rowOf(tx, req.session.id, true);
      const next = {
        mode: b.mode ?? cur?.mode ?? 'lines',
        lines: b.lines !== undefined ? cleanLines(b.lines) : (cur?.text_lines ?? []),
        html: cleaned ? cleaned.html : b.html !== undefined ? '' : (cur?.html_clean ?? ''),
        text: cleaned ? cleaned.text : b.html !== undefined ? '' : (cur?.html_text ?? ''),
      };
      if (next.mode === 'html' && !next.html.trim()) throw new Coded(422, 'html_empty', FOOTER_TEXT.htmlEmpty);
      const parts = new Set<string>();
      if (!cur || cur.mode !== next.mode) parts.add('mode');
      if (!cur || cur.text_lines.join('\n') !== next.lines.join('\n')) parts.add('lines');
      if (!cur || cur.html_clean !== next.html) parts.add('html');
      if (logoFromHtml) parts.add('logo');
      if (cur && !parts.size) return { row: cur, changed: false };
      const logo = logoFromHtml ? { key: logoFromHtml.key, mime: logoFromHtml.info.type, len: logoFromHtml.info.bytes, w: logoFromHtml.info.width, h: logoFromHtml.info.height, sha: logoFromHtml.sha256 }
        : cur?.logo_key ? { key: cur.logo_key, mime: cur.logo_mime!, len: cur.logo_bytes_len!, w: cur.logo_width!, h: cur.logo_height!, sha: cur.logo_sha256! } : null;
      if (logoFromHtml && cur?.logo_key) orphan.push(cur.logo_key);
      const args = [req.session.id, next.mode, next.lines, next.html, next.text, logo?.key ?? null, logo?.mime ?? null, logo?.len ?? null, logo?.w ?? null, logo?.h ?? null, logo?.sha ?? null];
      const row = (await (cur
        ? tx.query(`UPDATE user_footer SET mode = $2, text_lines = $3, html_clean = $4, html_text = $5, logo_key = $6, logo_mime = $7, logo_bytes_len = $8, logo_width = $9, logo_height = $10, logo_sha256 = $11, version = version + 1, updated_at = now() WHERE user_id = $1 RETURNING *`, args)
        : tx.query(`INSERT INTO user_footer (tenant_id, user_id, mode, text_lines, html_clean, html_text, logo_key, logo_mime, logo_bytes_len, logo_width, logo_height, logo_sha256) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`, args))).rows[0] as Row;
      await audit(tx, { actor: `user:${req.session.id}`, action: 'footer.updated', entity: 'user_footer', entityId: req.session.id, data: { version: row.version, parts: [...parts] } });
      return { row, changed: true };
    }).catch((e) => { if (logoFromHtml) this.purge(logoFromHtml.key); throw e; });
    for (const k of orphan) this.purge(k);
    return { ...(await this.dto(out.row)), changed: out.changed, cleaned: cleaned ? { report: cleaned.report, total: reportTotal(cleaned.report) } : null };
  }

  @Post('logo') @HttpCode(200)
  async logo(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.may(req);
    const b = parse(logoSchema, body);
    const bytes = new Uint8Array(Buffer.from(b.data.replace(/^data:[^,]*,/, ''), 'base64'));
    const kept = await this.keepLogo(req, bytes);
    const old: string[] = [];
    const row = await this.run(req, async (tx) => {
      const cur = await this.rowOf(tx, req.session.id, true);
      if (cur?.logo_key) old.push(cur.logo_key);
      const args = [req.session.id, kept.key, kept.info.type, kept.info.bytes, kept.info.width, kept.info.height, kept.sha256];
      const r = (await (cur
        ? tx.query(`UPDATE user_footer SET logo_key = $2, logo_mime = $3, logo_bytes_len = $4, logo_width = $5, logo_height = $6, logo_sha256 = $7, version = version + 1, updated_at = now() WHERE user_id = $1 RETURNING *`, args)
        : tx.query(`INSERT INTO user_footer (tenant_id, user_id, logo_key, logo_mime, logo_bytes_len, logo_width, logo_height, logo_sha256) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7) RETURNING *`, args))).rows[0] as Row;
      await audit(tx, { actor: `user:${req.session.id}`, action: 'footer.updated', entity: 'user_footer', entityId: req.session.id, data: { version: r.version, parts: ['logo'] } });
      return r;
    }).catch((e) => { this.purge(kept.key); throw e; });
    for (const k of old) this.purge(k);
    return this.dto(row);
  }

  @Delete('logo')
  async removeLogo(@Req() req: AuthedRequest) {
    this.may(req);
    const old: string[] = [];
    const row = await this.run(req, async (tx) => {
      const cur = await this.rowOf(tx, req.session.id, true);
      if (!cur?.logo_key) return cur;
      old.push(cur.logo_key);
      const r = (await tx.query(`UPDATE user_footer SET logo_key = NULL, logo_mime = NULL, logo_bytes_len = NULL, logo_width = NULL, logo_height = NULL, logo_sha256 = NULL, version = version + 1, updated_at = now() WHERE user_id = $1 RETURNING *`, [req.session.id])).rows[0] as Row;
      await audit(tx, { actor: `user:${req.session.id}`, action: 'footer.updated', entity: 'user_footer', entityId: req.session.id, data: { version: r.version, parts: ['logo_removed'] } });
      return r;
    });
    for (const k of old) this.purge(k);
    return this.dto(row);
  }

  @Delete()
  async remove(@Req() req: AuthedRequest) {
    this.may(req);
    const old: string[] = [];
    const row = await this.run(req, async (tx) => {
      const cur = await this.rowOf(tx, req.session.id, true);
      if (!cur) return null;
      if (cur.logo_key) old.push(cur.logo_key);
      const r = (await tx.query(`UPDATE user_footer SET mode = 'lines', text_lines = '{}', html_clean = '', html_text = '', logo_key = NULL, logo_mime = NULL, logo_bytes_len = NULL, logo_width = NULL, logo_height = NULL, logo_sha256 = NULL, version = version + 1, updated_at = now() WHERE user_id = $1 RETURNING *`, [req.session.id])).rows[0] as Row;
      await audit(tx, { actor: `user:${req.session.id}`, action: 'footer.updated', entity: 'user_footer', entityId: req.session.id, data: { version: r.version, parts: ['removed'] } });
      return r;
    });
    for (const k of old) this.purge(k);
    return this.dto(row);
  }

  /** What an UNSAVED footer would look like. Nothing is stored (not even the logo inside pasted HTML). `html` is the footer block as the mail will carry it, with the logo as a data URL so a browser can show it. */
  @Post('preview') @HttpCode(200)
  async preview(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.may(req);
    const b = parse(previewSchema, body);
    const cur = await this.run(req, (tx) => this.rowOf(tx, req.session.id));
    const mode = b.mode ?? cur?.mode ?? 'lines';
    const cleaned = b.html !== undefined && b.html.trim() ? this.cleanHtml(b.html) : null;
    const savedRef = cur ? logoRefOf(cur) : null;
    let logo: { type: 'image/png' | 'image/jpeg'; width: number; height: number; url: string } | null = null;
    if (b.logoData) {
      try {
        const bytes = await shrinkLogo(new Uint8Array(Buffer.from(b.logoData.replace(/^data:[^,]*,/, ''), 'base64'))); const info = inspectLogo(bytes);
        logo = { type: info.type, width: info.width, height: info.height, url: dataUrl(info.type, bytes) };
      } catch (e) { if (e instanceof LogoError) throw new Coded(422, `logo_${e.code}`, FOOTER_TEXT.logoType); throw e; }
    } else if (b.dropLogo) logo = null;
    else if (cleaned?.logo) logo = { type: cleaned.logo.info.type, width: cleaned.logo.info.width, height: cleaned.logo.info.height, url: dataUrl(cleaned.logo.info.type, cleaned.logo.bytes) };
    else if (savedRef) { const s = this.store(); const bytes = s ? await s.get(savedRef.key).catch(() => null) : null; if (bytes) logo = { type: savedRef.type, width: savedRef.width, height: savedRef.height, url: dataUrl(savedRef.type, bytes) }; }
    const ref = logo ? { key: '', type: logo.type, sha256: '', width: logo.width, height: logo.height, bytes: 0 } : null;
    const htmlClean = cleaned ? cleaned.html : b.html !== undefined ? '' : (cur?.html_clean ?? '');
    const htmlText = cleaned ? cleaned.text : b.html !== undefined ? '' : (cur?.html_text ?? '');
    const r = renderFooter({ mode, text_lines: b.lines ?? cur?.text_lines ?? [], html_clean: htmlClean, html_text: htmlText, logo: ref });
    const report: FooterCleanReport | null = cleaned?.report ?? null;
    return {
      empty: r === null,
      html: r ? r.html.split(`cid:${LOGO_CID}`).join(logo?.url ?? '') : '',
      text: r ? `-- \n${r.text}` : '',
      logoDataUrl: logo?.url ?? null,
      usesLogo: r?.usesLogo ?? false,
      report, removedTotal: report ? reportTotal(report) : 0,
      htmlClean,
    };
  }
}

